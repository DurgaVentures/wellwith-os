# Offline WhatsApp invoice rehearsal

This tool runs outside Cloud Functions. It has no Firebase connection, recipient, sender, hosted file or template activation. Use synthetic input only until seller snapshot capture, recipient verification and release controls are independently reviewed. The separate identity-review HTTP test in Functions validation never loads the renderer.

## Local requirements

Use the Functions build, Node, Python 3.10+, Playwright with local Chromium, fontTools and local Noto Sans plus Noto Sans Kannada TTFs (Regular and Bold). QA uses Poppler pdfinfo, pdffonts and pdftotext. Tested with Playwright 1.62, Chromium 158, fontTools 4.61.1 and the installed Debian fonts-noto-core package. Set WA_CHROMIUM to a trusted local executable if the Playwright browser is not installed. WA_NOTO_DIR defaults to /usr/share/fonts/truetype/noto. Both families are licensed under SIL Open Font License 1.1. Use the package's accompanying license when provisioning fonts. No font binary, browser or additional deployed dependency is added to this repository.

With dependencies installed, run from the repository root

    npm --prefix functions run build
    node --test functions/test/whatsappInvoicePrint.test.mjs functions/test/whatsappInvoiceTemplate.test.mjs
    python scripts/whatsapp/test_invoice_pdf.py

For a single synthetic file, choose an unused output path and run

    node --input-type=module -e "import {fixture,company} from './functions/test/whatsappInvoicePrint.fixture.mjs'; console.log(JSON.stringify({sale:fixture('exhibition'),seller:company}))" | python scripts/whatsapp/invoice_pdf.py > sample.pdf

The CLI reads JSON from stdin and writes PDF bytes to stdout. Check the exit code before retaining any output. The renderer validates the sale through invoicePrintModel, formats INR amounts as in the A4 view, escapes text, blocks network resources and embeds local font subsets. It refuses unsupported glyphs or oversized sections. It repeats table headings and groups closing totals. Wall-clock metadata is removed without changing PDF offsets. Byte reproducibility is tested on a fixed toolchain. Browser, operating system and font updates can affect layout and bytes. The PDF is sensitive even if delivery is blocked. Do not publish it or log input.

## Template simulation

See [Meta's media template example](https://www.postman.com/meta/whatsapp-business-platform/request/2qbotrb/send-message-template-media) and [template catalog fields](https://developers.facebook.com/docs/graph-api/reference/whats-app-business-account/message_templates/). The local simulator deliberately supports a smaller contract. It requires one reviewed account, ID, name and exact language across a complete catalog snapshot. It checks APPROVED status, UTILITY category, a DOCUMENT header, a matching body with one positional invoice number slot, and no other components. Ten MiB is a local simulation cap. The PDF prefix and EOF check does not authenticate content or prove a valid PDF. Use a trusted renderer, never an arbitrary upload.

The output is a disabled mapping only. No access token, phone, media ID, link or send API is accepted. The caller would still need live revalidation of template approval, ownership, permission, sale version, private artifact integrity and explicit authorization. This simulator does not query Meta, establish approval or change the existing template sender.
