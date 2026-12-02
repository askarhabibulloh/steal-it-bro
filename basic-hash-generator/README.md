# Hash Generator

Hash Generator is a browser-based tool for generating MD5, SHA-1, SHA-256, and SHA-512 hashes from either a text input or an uploaded file. All hashing is performed locally in the browser, so no data is sent to a server. A quick preview of the application is available at [hash-generator.labnya-aska.my.id](https://hash-generator.labnya-aska.my.id).

## Modes

- **Text Input** — hash any string as you type.
- **File Input** — hash a file's bytes (MD5, SHA-1, SHA-256, SHA-512).
- **Random ID** — generate a cryptographically random ID and hash it.
- **JTR Hash Extractor** — extract crackable hashes from archives and documents using John the Ripper compiled to WebAssembly, then crack them with hashcat.

## JTR Hash Extractor

The extractor runs [John the Ripper](https://www.openwall.com/john/) (WASM build) inside a Web Worker. Drop a file and it picks the right `*2john` extractor automatically:

| Format                                   | Extractor     | hashcat mode                                   |
| ---------------------------------------- | ------------- | ---------------------------------------------- |
| 7-Zip (`.7z`)                            | `7z2john`     | 11600                                          |
| RAR (`.rar`)                             | `rar2john`    | 12500 / 23800 (RAR3), 13000 (RAR5)             |
| ZIP (`.zip`, `.zipx`)                    | `zip2john`    | 17200 (AES), 13600 (ZipCrypto)                 |
| Apple DMG (`.dmg`)                       | `dmg2john`    | 19800                                          |
| PDF (`.pdf`)                             | `pdf2john`    | 10500                                          |
| Office (`.doc(x)`, `.xls(x)`, `.ppt(x)`) | `office2john` | 9400 / 9500 / 9600 / 25300, 9700 / 9720 / 9800 |

For each extracted hash line the tool shows the hashcat mode and generates ready-to-run **wordlist**, **brute-force**, and **mask** commands, plus a mask builder. Hashes can be copied individually or downloaded as a `.txt` file.

### Requirements

- The WASM assets must be present in `assets/`: `jtr.js`, `jtr.wasm`, and `jtr.data` (they must stay together — the loader resolves the `.wasm`/`.data` files relative to `assets/`).
- The site must be served over **HTTP(S)**. Web Workers, `importScripts`, and WASM loading do not work from `file://`. For local testing:

  ```sh
  python3 -m http.server 8000
  # then open http://localhost:8000
  ```

### Notes

- Extraction only — cracking is left to hashcat (much faster than the WASM build).
- RAR3 `-p` hashes embed the entire encrypted file, so a single hash line can be megabytes long. When that happens the commands reference `hashes.txt` instead of an inline hash; use the **Download hashes.txt** button.
- Only the extractors bundled in this WASM build are available (7z, RAR, ZIP, DMG, PDF, Office).

## Credits

Hash extraction is powered by [John the Ripper](https://www.openwall.com/john/) (GPLv2), built to WebAssembly.

## JTR WASM License

The bundled `assets/jtr.js`, `assets/jtr.wasm`, and `assets/jtr.data` are from
the [ezyZip/password-recovery](https://github.com/ezyZip/password-recovery/tree/690c5e5b184c8b19698e74c1fbe7e09cda7405d7)
WebAssembly project at commit `690c5e5b184c8b19698e74c1fbe7e09cda7405d7`.
The project is distributed under GPLv2.

- License text: [LICENSE](LICENSE)
- Third-party notices: [NOTICE](NOTICE)
- Corresponding source archive: [pinned upstream source](https://github.com/ezyZip/password-recovery/archive/690c5e5b184c8b19698e74c1fbe7e09cda7405d7.zip)
- Build instructions: [build-jtr-wasm.sh](https://github.com/ezyZip/password-recovery/blob/690c5e5b184c8b19698e74c1fbe7e09cda7405d7/build-jtr-wasm.sh)
