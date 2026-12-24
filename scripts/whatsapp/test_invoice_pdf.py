"""Synthetic offline acceptance checks. Requires Poppler CLI tools on PATH."""
import json
import os
import subprocess
import unittest
from invoice_pdf import HERE, render, validated, sync_playwright


def source(channel):
    code = """import {fixture,company} from './test/whatsappInvoicePrint.fixture.mjs';
    console.log(JSON.stringify({sale:fixture(process.argv[1]),seller:company}));"""
    return json.loads(subprocess.check_output(['node', '--input-type=module', '-e', code, channel],
                                              cwd=HERE.parents[1] / 'functions'))


def content(pdf):
    return subprocess.check_output(['pdftotext', '-layout', '-', '-'], input=pdf).decode()


def payload(sample):
    return json.dumps(sample, ensure_ascii=False).encode()


class PrintTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.pw = sync_playwright().start()
        cls.browser = cls.pw.chromium.launch(executable_path=os.environ.get('WA_CHROMIUM'))

    @classmethod
    def tearDownClass(cls):
        cls.browser.close()
        cls.pw.stop()

    def test_fields(self):
        for channel in ['store', 'online', 'b2b', 'exhibition']:
            with self.subTest(channel=channel):
                raw = payload(source(channel))
                data = validated(raw)
                m = data['model']
                pdf = render(self.browser, raw)
                pages = content(pdf).strip().split('\f')
                self.assertEqual(len(pages), 1)
                text = ' '.join(pages[0].split())
                for value in [*m['seller'].values(), *m['buyer'].values(), m['invoiceNo'],
                              m['invoiceDate'], m['actualSaleDate'], m['channel'], m['paymentMode'],
                              m['signature'], m['footer'], m['disclaimer'], *data['columns']]:
                    self.assertIn(value, text)
                for row in data['cells'] + data['totals']:
                    self.assertIn(' '.join(row), text)
                self.assertNotIn('PRIVATE', text)
                self.assertIn('A4', subprocess.check_output(['pdfinfo','-'],input=pdf).decode())
                if channel == 'store':
                    self.assertEqual(pdf, render(self.browser, raw))

    def test_kannada_and_page_breaks(self):
        sample = source('exhibition')
        sample['sale']['customerName'] = 'ಪರೀಕ್ಷೆ ಗ್ರಾಹಕ'
        sample['sale']['items'][0]['productName'] = 'ಜೇನುತುಪ್ಪ'
        free = sample['sale']['items'][-1]
        sample['sale']['items'].extend({**free, 'sku':f'SKU-{n:03}'} for n in range(86))
        pdf = render(self.browser, payload(sample))
        pages = content(pdf).strip().split('\f')
        self.assertGreater(len(pages), 2)
        for page in pages:
            if 'SKU-' in page:
                self.assertIn('Product / Description', page)
        text = ''.join(pages)
        for n in range(86):
            self.assertEqual(text.count(f'SKU-{n:03}'), 1)
        self.assertEqual(text.count('Invoice total'), 1)
        self.assertIn('₹105.21', pages[-1])
        fonts = subprocess.check_output(['pdffonts','-'],input=pdf).decode()
        self.assertIn('NotoSansKannada',fonts)
        self.assertNotIn('�',text)
        print(len(pages), 'pages with Kannada and 88 rows')

    def test_holds(self):
        sample = source('online')
        for name in ['🦊','a'*5000]:
            sample['sale']['customerName'] = name
            with self.assertRaises(ValueError):
                render(self.browser, payload(sample))


if __name__ == '__main__':
    unittest.main(verbosity=2)
