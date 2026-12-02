#!/usr/bin/env bash
# crack-vast.sh — rent the cheapest matching GPU, run hashcat,
# upload the result, then destroy the instance.
#
# Usage:
#   ./crack-vast.sh <hash> <hashcat-mode> <attack> [mask|wordlist-url] [--keep]
#   ./crack-vast.sh '$rar5$16$...$fce3700208905a01' 13000 mask '?u?d?d'
#   ./crack-vast.sh '$pkzip$1*2*...' 13600 wordlist https://example.com/rockyou.txt
set -eo pipefail

KEEP=0
ARGS=()
for a in "$@"; do
  if [ "$a" = "--keep" ]; then KEEP=1; else ARGS+=("$a"); fi
done
set -- "${ARGS[@]}"

HASH="${1:?hash required}"
MODE="${2:?hashcat mode required, e.g. 13000}"
ATTACK="${3:-mask}"
ARG4="${4:-?a?a?a?a?a?a?a?a}"

DISK=8
GPU="RTX_5080"
IMAGE="dizcza/docker-hashcat:cuda"
SSH_KEY="$PWD/kunci_vastai"
BLACKLIST_FILE="$PWD/blacklist.txt"
BIN="jtr-$(date +%s)-$RANDOM"

INSTANCE_ID=""
DESTROYED=0

q() { printf "'%s'" "$(printf '%s' "$1" | sed "s/'/'\\\\''/g")"; }

destroy_instance() {
  local id="$1"
  [ -z "$id" ] && return 0
  [ "$DESTROYED" -eq 1 ] && return 0
  DESTROYED=1
  if [ "$KEEP" -eq 1 ]; then
    echo ">> --keep: instance $id left running."
    echo "   Destroy manually: vastai destroy instance $id -y"
    return 0
  fi
  echo ">> Destroying instance $id…"
  local attempt
  for attempt in 1 2 3; do
    if vastai destroy instance "$id" -y; then
      echo ">> Instance $id destroyed."
      return 0
    fi
    echo "!! destroy failed (attempt $attempt), retrying in 5s…" >&2
    sleep 5
  done
  echo "!! FAILED to destroy $id — run: vastai destroy instance $id -y" >&2
}

on_exit() {
  local rc=$?
  destroy_instance "$INSTANCE_ID"
  exit "$rc"
}
trap on_exit EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

# ---------- blacklist ----------
BLACK_FILTER=""
if [ -s "$BLACKLIST_FILE" ]; then
  IDS=$(grep -v '^[[:space:]]*#' "$BLACKLIST_FILE" | grep -v '^[[:space:]]*$' | paste -sd, -)
  if [ -n "$IDS" ]; then
    BLACK_FILTER="machine_id notin [$IDS]"
    echo ">> Blacklisted machines: $IDS"
  fi
fi

# ---------- find offer ----------
echo ">> Searching cheapest $GPU (disk ${DISK}GB)…"
OFFER_JSON=$(vastai search offers \
  "gpu_name=$GPU num_gpus=1 rentable=true verified=true disk_space>=${DISK} \
   direct_port_count>=1 $BLACK_FILTER" \
  -t on-demand -o 'dph+' --limit 1 --raw)

OFFER_ID=$(printf '%s' "$OFFER_JSON" \
  | python3 -c 'import sys,json; d=json.load(sys.stdin); print(d[0]["id"] if d else "")')
MACHINE_ID=$(printf '%s' "$OFFER_JSON" \
  | python3 -c 'import sys,json; d=json.load(sys.stdin); print(d[0]["machine_id"] if d else "")')

if [ -z "$OFFER_ID" ]; then
  echo "!! No $GPU offers. Try another GPU or relax the filters." >&2
  exit 1
fi
echo ">> Selected offer: $OFFER_ID (machine $MACHINE_ID)"

# ---------- onstart ----------
case "$ATTACK" in
  mask)
    HC_CMD="hashcat -m $MODE -a 3 /workspace/hashes.txt $(q "$ARG4")" ;;
  brute)
    HC_CMD="hashcat -m $MODE -a 3 -i --increment-max 8 /workspace/hashes.txt $(q '?a?a?a?a?a?a?a?a')" ;;
  wordlist)
    HC_CMD="curl -fsSL $(q "$ARG4") -o /workspace/wordlist.txt && \
hashcat -m $MODE -a 0 /workspace/hashes.txt /workspace/wordlist.txt" ;;
  *) echo "!! attack must be mask|brute|wordlist" >&2; exit 1 ;;
esac

ONSTART=$(cat <<EOF
#!/bin/bash
set -x
export DEBIAN_FRONTEND=noninteractive
if ! command -v curl >/dev/null 2>&1 || [ ! -f /etc/ssl/certs/ca-certificates.crt ]; then
  apt-get update -qq && apt-get install -y -qq curl ca-certificates >/dev/null 2>&1
fi
mkdir -p /workspace && cd /workspace
printf '%s\n' $(q "$HASH") > hashes.txt

$HC_CMD --potfile-path /workspace/hashcat.potfile --status --status-timer 30 \
  > /workspace/hashcat.log 2>&1 || true

hashcat -m $MODE /workspace/hashes.txt --potfile-path /workspace/hashcat.potfile --show \
  > /workspace/cracked.txt 2>&1 || true

# hashcat --show prints nothing when the potfile has no match; fall back to
# the potfile itself so the uploaded file is never empty.
if [ ! -s /workspace/cracked.txt ] && [ -s /workspace/hashcat.potfile ]; then
  cp /workspace/hashcat.potfile /workspace/cracked.txt
fi
if [ ! -s /workspace/cracked.txt ]; then
  echo "No password recovered (hash not cracked)." > /workspace/cracked.txt
fi

upload() {
  local f="\$1" name="\$2"
  # Filebin: POST /{bin}/{filename} with the raw body (filename lives in the path).
  # The old "POST / + filename header" form is deprecated and creates a random bin.
  curl -sS --tlsv1.2 --retry 3 --retry-delay 5 --connect-timeout 20 \
       -X POST --data-binary "@\$f" "https://filebin.net/$BIN/\$name" >/dev/null 2>&1 && return 0
  curl -sS --retry 3 --retry-delay 5 --connect-timeout 20 -F "file=@\$f" https://0x0.st && return 0
  curl -sS --retry 3 --retry-delay 5 --connect-timeout 20 --upload-file "\$f" "https://transfer.sh/\$name" && return 0
  echo "UPLOAD FAILED: \$name"
}

echo "FILEBIN: https://filebin.net/$BIN"
upload /workspace/cracked.txt cracked.txt
upload /workspace/hashcat.log hashcat.log
echo "RESULT: https://filebin.net/$BIN"
EOF
)

if [ "${#ONSTART}" -gt 4048 ]; then
  echo "!! onstart is ${#ONSTART} chars (>4048). Hash too large." >&2
  exit 1
fi

# ---------- rent ----------
echo ">> Creating instance…"
INSTANCE_ID=$(vastai create instance "$OFFER_ID" \
  --image "$IMAGE" --disk "$DISK" --ssh --direct \
  --label "jtr-crack" --onstart-cmd "$ONSTART" --raw \
  | python3 -c 'import sys,json; print(json.load(sys.stdin)["new_contract"])')
echo ">> Instance: $INSTANCE_ID"

# ---------- wait for running ----------
echo ">> Waiting for instance to be running…"
STATUS=""
for i in $(seq 1 60); do
  STATUS=$(vastai show instances --raw \
    | python3 -c "import sys,json; d=json.load(sys.stdin); \
i=[x for x in d if x['id']==$INSTANCE_ID]; print(i[0]['actual_status'] if i else 'none')")
  echo "   [$i] status=$STATUS"
  case "$STATUS" in
    running) break ;;
    exited|unknown|offline|none)
      echo "!! Bad status ($STATUS). Aborting." >&2; exit 1 ;;
  esac
  sleep 10
done
[ "$STATUS" = "running" ] || { echo "!! Timed out waiting for running." >&2; exit 1; }

# ---------- ssh ----------
read -r SSH_HOST SSH_PORT < <(vastai show instances --raw \
  | python3 -c "import sys,json; d=json.load(sys.stdin); \
i=[x for x in d if x['id']==$INSTANCE_ID][0]; print(i['ssh_host'], i['ssh_port'])")
echo ">> SSH: root@$SSH_HOST -p $SSH_PORT"

# ---------- wait for hashcat ----------
echo ">> Waiting for hashcat to finish (checking every 30s)…"
for i in $(seq 1 120); do
  if ssh -o StrictHostKeyChecking=no -o ConnectTimeout=10 -o BatchMode=yes \
       -i "$SSH_KEY" -p "$SSH_PORT" "root@$SSH_HOST" \
       'test -f /workspace/cracked.txt' 2>/dev/null; then
    echo ">> Done."
    break
  fi
  sleep 30
done

# ---------- results ----------
echo ">> Results:"
ssh -o StrictHostKeyChecking=no -o BatchMode=yes -i "$SSH_KEY" -p "$SSH_PORT" \
  "root@$SSH_HOST" 'cat /workspace/cracked.txt; echo; tail -n 20 /workspace/hashcat.log' || true

echo ">> Filebin: https://filebin.net/$BIN"

# ---------- explicit destroy (trap is the safety net) ----------
destroy_instance "$INSTANCE_ID"
