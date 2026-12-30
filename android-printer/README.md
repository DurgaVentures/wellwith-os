# WELLWITH Printer – Android EC58B experimental companion

**Draft only. Not a production release or proof of printer compatibility.** This standalone, dependency-free Java app targets the Everycom EC58B label (58 mm, USB + Bluetooth, ESC/POS). Vyapar Android printing was reported working. That does not establish the specific Bluetooth service or ESC/POS bitmap mode. EC58B model-specific manufacturer protocol/SDK documentation could not be verified. First test SPP (Bluetooth Classic) and 384-dot GS v 0 raster with the real printer; if incompatible, stop and obtain the correct vendor SDK/verify BLE characteristics. iOS direct printing is **not** supported by this Android app.

## Controlled device test (after separate debug APK approval)
1. Android Settings: pair EC58B; disconnect it from Vyapar or other hosts. Return to the companion.
2. Open the companion, choose the paired device explicitly and allow Nearby Devices permission where required. No discovery, no auto-connect, no reflection/insecure-RFCOMM fallback.
3. Tap Print TEST, then confirm. Only a synthetic print ("NOT AN INVOICE") is sent. Check full text, black marks on both edges, no gaps or corruption. Only after the paper is correct, tap "Test physically printed correctly" to enable invoice print in this session.
4. On WELLWITH OS, use Sales Register → View bill → Print 58 mm → Share receipt image; select WELLWITH Printer in Android's chooser. The existing register generates its canonical 384-dot PNG with invoice details/GST/payment; this app does not recalculate any amount. On phones without file-sharing support, download manually and share via a compatible file manager, or continue using Windows COM.
5. Review the image in the companion and choose Print shared receipt → Print one copy. This is **not one-click PWA printing**. A share sender cannot be authenticated by Android, so MIME and exact dimensions are validated and the operator reviews the full receipt; no image prints automatically. Do not test using actual customer data until approval and synthetic tests succeed.
6. Verify paper. Submitted bytes do not guarantee a physical print. On failure or uncertain outcome, check paper and reshare deliberately; no background retries or duplicate automatic sends.

## Guarantees and limitations
- No changes to existing Svelte app, Windows COM/GST Invoice & Printer, data, payments, settings or deployments. No Firebase/network SDK, internet permission, file persistence, cloud queue, storage permission, backup, release signing keys, or recurring fee.
- Android 8+; target 35; explicit paired-device permission. Classic RFCOMM secure SPP only. Connection aborts after 15s and write after 45s; pause closes the socket; exceptions after attempted output report uncertain. Review physical receipt after any uncertainty.
- Receipt PNG single content URI, max 2 MiB, exact 384px width, max 4096px height, PNG signature/IHDR and decoded metadata validated before full allocation. No scaling or truncation. Monochrome 24-row stripes, no cash drawer or cutter pulses. Preview/sender grant is memory only, cleared on stop/discard/print, and secure window suppresses screenshots/recents. A share cannot prove source authenticity; no network or customer data is written.
- Verification state is in-memory and tied to explicitly selected bonded device this session. No persistent printer auto-selection.
- A browser release to expose a direct shortcut and a real native-wrapper one-click bridge are separate changes, not included.
- If paper shows gaps, wrong width or incorrect glyphs despite successful data transmission, stop customer printing; determine supported ESC/POS graphics command and buffer from vendor. SPP connection refusal is not evidence the printer is faulty: some firmware may expose BLE or require a vendor implementation. Do not guess UUID characteristics or bypass security.

## Build and test
Install JDK 17, Gradle 8.9, Android SDK platform 35 and the compatible Android build tools. From this folder run:
```
bash tests/check-raster.sh
gradle --no-daemon :app:assembleDebug
```
Pure Java checks have no Android dependencies. PR-only CI uses a known hosted SDK and compiles a debug build; it does not upload/distribute any APK, use secrets, merge or deploy. Install/sign/release requires a later authorization. No hardware test is implied by CI. Native transport and Android lifecycle tests require a controlled phone and printer.

## References
- [Android Bluetooth permissions](https://developer.android.com/develop/connectivity/bluetooth/bt-permissions)
- [Android RFCOMM/SPP BluetoothDevice APIs](https://developer.android.com/reference/android/bluetooth/BluetoothDevice)
- [Android blocking connect and cancellation](https://developer.android.com/develop/connectivity/bluetooth/connect-bluetooth-devices)
- [Android blocking reads/writes](https://developer.android.com/develop/connectivity/bluetooth/transfer-data)
- [Android receive data via share](https://developer.android.com/develop/ui/compose/sharing/receive)
- [Android bitmap decode bounds](https://developer.android.com/reference/android/graphics/BitmapFactory.Options)
- [Android Gradle plugin compatibility](https://developer.android.com/build/releases/about-agp)
- [GitHub runner preinstalled Android platform 35](https://github.com/actions/runner-images/blob/main/images/ubuntu/Ubuntu2404-Readme.md)
