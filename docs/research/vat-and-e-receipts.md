# VAT rates and e-receipts for online B2C sales of stationery, toys and gifts (Egypt)

Research ticket: #635 (map #631). Public-law facts only. Dates are as of 2026-12-30.

## How to read this file

- **Verified (primary text):** read from the ETA's own English translation of the VAT Law No. 67 of 2016 (translation updated 15 January 2023; `https://eta.gov.eg/sites/default/files/2024-02/Law-english-no.67-2016.pdf.pdf`) and the ETA English translation of the Executive Regulations (`https://eta.gov.eg/sites/default/files/2024-02/VAT-Executive-Regulations-English.pdf`). Article numbers are the translation's.
- **Secondary (reported, not read in primary text):** law-firm and tax-news summaries of the 2025–2026 amendments.
- **Unverified:** anything marked so. No rate in this file is taken from a vendor or blog.

## Decision flow

```mermaid
flowchart TD
    A[Online B2C sale in Egypt] --> B{Goods on the exemption list?<br/>Law Art. 24 list}
    B -- Yes, e.g. notebooks, books, paper --> C[Exempt, no output VAT]
    B -- No --> D{Listed in Goods and Service Table?<br/>Table tax or VAT+table}
    D -- Not found for toys or gifts<br/>in the 2023 translation --> E[Standard rate 14%<br/>Art. 3, unverified for 2026]
    D -- Yes --> F[Table tax and VAT rules apply<br/>not analysed here]
    E --> G[Taxable value includes seller-charged<br/>packaging and transport, Art. 10(2)(b)]
    G --> H{E-receipt obligation?<br/>named in an ETA Head decision}
    H -- Not named --> I[No e-receipt obligation found]
    H -- Named --> J[Issue e-receipt via ETA system<br/>fields unverified]
```

## Findings

### 1. Standard VAT rate

- **Verified:** VAT Law Art. 3: "Standard VAT rate on goods and services shall be (13%) for fiscal year 2016/2017, and shall be (14%) as of the beginning of fiscal year 2017/2018", with 1% of that tax allocated to social justice programmes. A 5% rate applies to machinery and equipment used in manufacturing, except buses and passenger cars. Exports are zero-rated under the Executive Regulations.
- **Secondary, 2025:** Law No. 157 of 2025 (published 17 July 2025, effective 18 July 2025) amended the VAT Law. Reported summaries (EY, PwC, KPMG, vatupdate.com) say the standard rate is still 14%.
- **Unverified:** whether any 2026 amendment changed the standard rate. Reported but not read: Ministerial Decree No. 639 of 2026 (amending the Executive Regulations, 5 November 2026), and a Law 149 of 2026 reported by Deloitte as changing VAT treatment of certain goods. Their contents were not read.

### 2. Stationery

- **Verified:** Exemption list, item 26: "Notebooks, books, educational booklets, newspapers and magazines." Item 25: "Pulp, baggase, newspapers as well as printing and writing paper."
- **Not found:** pens, pencils, folders, and other stationery are not listed in the 2023 translation's exemption list or its Goods and Service Table. The Table's searched terms (toy, game, gift, stationery) produced no hits in the translation.
- **Unverified:** how the exemption items were amended in 2025–2026. The translation notes items 5, 12, 14, 15 and 17 were replaced by Law 3 of 2022, so the list may have changed since the translation.

### 3. Toys and gifts

- **Not found:** no toy, game or gift entry in the exemption list or the Goods and Service Table of the 2023 translation. The translation's table covers tobacco, oil, beverages, vehicles and cosmetics, among others.
- **Unverified:** the 2025 amendments list recreational and entertainment items in the table; the reported summaries do not name toys or gifts. Whether any toy or gift line was added in 2025–2026 is not verified.
- **Reading:** if no entry applies, the standard 14% rate is the default under Art. 2 and Art. 3. This reading is a legal inference, not a verified rate.

### 4. Delivery fee

- **Verified:** VAT Law Art. 10(2): "the value to be declared in the tax return shall include the following: a) Amounts collected from the purchaser or the service recipient under any name as long as such amounts are related to commodity sale or service provision; and b) All incidental expenses, such as the costs of commission, packaging, sorting, transportation, insurance, charged by the seller on the purchaser and/or importer."
- **Verified:** Executive Regulations Art. 11(1): the value is "the value actually paid or to payable ... in consideration for taxable goods or services listed in the tax invoice issued by the seller to an independent buyer".
- **Reading:** a delivery fee the seller charges the buyer falls within Art. 10(2)(b) and is therefore part of the taxable value, if the delivery is taxed as part of the sale. Whether the delivery service is separately taxable at 14%, or exempt, is not verified. Freight on imported exempt items is listed as exempt (exemption item 15, "freight services as to imported items" of processed legumes, grains, salt and spices); that is not a general delivery exemption.
- **Unverified:** whether ETA guidance treats delivery as a separate supply in e-commerce. Not found in the sources read.

### 5. E-receipt (electronic receipt for final consumers)

- **Verified (ETA register, read via the ETA site):** the e-receipt obligation is set by MoF Decision 230/2022 (base decision), replaced in part by MoF Decision 38/2024. Obligation is wave-by-wave, set by ETA Head decisions that name taxpayers. Taxpayers can check their obligation with a tax registration number on the ETA lookup page. Newest numbered Head decision on the ETA register: 361/2025 (phase 9.1).
- **Unverified (third-party site, lookuptax):** Decision 361/2025 effective 15 November 2025; a phase 9.2 date of 31 December 2025 in MoF Decision 38/2024 without a naming Head decision. No 2026 e-receipt decision was found on the ETA register.
- **Not found:** the mandatory e-receipt fields. The ETA guide points to an SDK and FAQ PDFs that were not opened. Third-party lists (receipt UUID, previous-UUID chain, printed UUID and QR code, buyer national ID above EGP 150,000) are unverified and must be checked against the FAQ or Decision 230/2022.
- **Verified (VAT Law Art. 52):** the Executive Regulations define the control systems over IT systems and electronic sale machines used by registrants.
- **Unverified:** whether an online sale is an "electronic sale machine" sale or falls under a different e-receipt rule. Not determined.

### 6. Pricing rule already in the repository

`docs/business/checkout-and-orders.md` (CO-9) states prices include VAT. This is a product rule; this file does not assess its legal basis.

## Questions for the accountant (values the accountant must supply)

1. Current standard VAT rate for the relevant goods in force on the sale date, after the 2025 and 2026 amendments (14% in 2023–2025 sources; 2026 status unverified).
2. Whether any 2025–2026 amendment added toys, games, gifts or stationery to the exemption list or the table tax schedule, with the decree number.
3. Whether a delivery fee charged to the buyer is taxed at the goods rate, or as a separate service at a different rate, and whether any exemption applies.
4. Whether the seller is named in an ETA Head decision for e-receipts, and the effective date that applies.
5. The mandatory e-receipt fields and content, from the current ETA SDK or FAQ, with the version date.
6. Whether a registered trader must issue an e-invoice or e-receipt for online B2C sales, or whether the e-receipt route applies instead.
7. Any threshold (registration or reporting) that changes the position for this kind of seller.

## Sources

- VAT Law No. 67 of 2016, ETA English translation (updated 15 January 2023): https://eta.gov.eg/sites/default/files/2024-02/Law-english-no.67-2016.pdf.pdf (read, text extracted locally)
- VAT Executive Regulations, ETA English translation: https://eta.gov.eg/sites/default/files/2024-02/VAT-Executive-Regulations-English.pdf (read, text extracted locally)
- ETA e-receipt register and guide: https://www.eta.gov.eg/ar/content/qrarat-alalzam-baltaml-balaysal-alalktrwny ; https://www.eta.gov.eg/ar/content/e-receipt-services (Arabic; read via fetch agent, not verified line by line)
- Secondary, not verified in primary text: EY tax alerts 22 July 2025 and 18 November 2025; PwC Egypt other taxes summary; KPMG TNF Egypt (Aug 2025); lookuptax e-receipt pages; vatupdate.com (23 July 2025).

## Limits

- The ETA PDF translations are the only primary texts read in full. The Arabic originals and the 2025–2026 amending decrees were not read.
- The e-receipt decision PDFs (230/2022, 38/2024, 361/2025) were not opened.
- No rate in this file was taken from a secondary source. Where a secondary source is cited, it is cited only for a fact labelled as secondary.
