# Rebuild the free formats in public/formats:
#   python3 apps/site/scripts/make_formats.py apps/site/public/formats
#   cd apps/site/public/formats && soffice --headless --convert-to pdf *.xlsx
# Needs openpyxl, LibreOffice and the Noto Sans Devanagari font installed (apps/mobile/assets).
"""Builds the free challan and bill formats (xlsx) in English and Marathi."""
import sys
from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.worksheet.page import PageMargins

OUT = sys.argv[1]
THIN = Side(style="thin", color="555555")
BOX = Border(left=THIN, right=THIN, top=THIN, bottom=THIN)
FILL = PatternFill("solid", fgColor="EDEDED")

L = {
    "en": {
        "font": "Noto Sans",
        "plant": "Crusher / plant name", "address": "Address", "gstin": "GSTIN", "phone": "Phone",
        "challan": "DELIVERY CHALLAN", "copy": "Plant copy / Customer copy",
        "no": "Challan no.", "date": "Date", "time": "Time", "vehicle": "Vehicle no.", "driver": "Driver",
        "customer": "Customer", "site": "Delivery site", "material": "Material",
        "gross": "Gross weight (kg)", "tare": "Tare weight (kg)", "net": "Net weight (kg)",
        "tpb": "Tons per brass", "brass": "Quantity (brass)", "rate": "Rate per brass (₹)", "amt": "Amount (₹)",
        "freight": "Freight (₹)", "royalty": "Royalty pass no.", "total": "Total (₹)",
        "paid": "Paid at gate (₹)", "mode": "Cash / UPI / Credit", "balance": "Balance on account (₹)",
        "sig_driver": "Driver's signature", "sig_recv": "Receiver's signature", "sig_plant": "For the plant",
        "note": "1 brass = 100 cubic feet. Net = gross − tare. Brass = net (kg) ÷ 1000 ÷ tons per brass.",
        "made": "Free format from crusherdesk.com. CrusherDesk prints this challan from a phone in under 30 seconds.",
        "inv": "TAX INVOICE", "bos": "BILL (NOT A TAX INVOICE)",
        "billno": "Invoice no.", "billdate": "Invoice date", "billno_n": "Bill no.", "billdate_n": "Bill date", "grand_n": "Bill total (₹)", "period": "Period",
        "billto": "Bill to", "rgstin": "Customer GSTIN", "state": "State and code", "pos": "Place of supply",
        "deliv": "Delivery address (if different)",
        "cols": ["Sr", "Challan no.", "Date", "Vehicle", "Material", "HSN", "Qty", "Unit", "Rate (₹)", "Taxable value (₹)"],
        "cols_n": ["Sr", "Challan no.", "Date", "Vehicle", "Material", "Qty", "Unit", "Rate (₹)", "Amount (₹)"],
        "goods": "Value of goods (₹)", "sub": "Taxable value (₹)", "subn": "Total", "cgst": "CGST %", "sgst": "SGST %", "igst": "IGST %",
        "freightl": "Freight (₹)", "royl": "Royalty (₹)", "grand": "Invoice total (₹)", "words": "Amount in words",
        "rc": "Tax payable on reverse charge: Yes / No", "auth": "Authorised signatory",
        "check": "Check this format with your CA before using it as a tax invoice.",
        "billmade": "Free format from crusherdesk.com. CrusherDesk makes this bill from your challans in a few taps.",
    },
    "mr": {
        "font": "Noto Sans Devanagari",
        "plant": "क्रशर / प्लांटचं नाव", "address": "पत्ता", "gstin": "GSTIN", "phone": "फोन",
        "challan": "डिलिव्हरी चलन", "copy": "प्लांट प्रत / ग्राहक प्रत",
        "no": "चलन क्र.", "date": "तारीख", "time": "वेळ", "vehicle": "गाडी नंबर", "driver": "ड्रायव्हर",
        "customer": "ग्राहक", "site": "डिलिव्हरीचं ठिकाण", "material": "माल",
        "gross": "भरलेले वजन (किलो)", "tare": "रिकामे वजन (किलो)", "net": "निव्वळ वजन (किलो)",
        "tpb": "टन प्रति ब्रास", "brass": "प्रमाण (ब्रास)", "rate": "दर प्रति ब्रास (₹)", "amt": "रक्कम (₹)",
        "freight": "भाडं (₹)", "royalty": "रॉयल्टी पास क्र.", "total": "एकूण (₹)",
        "paid": "गेटवर दिलेले (₹)", "mode": "रोख / UPI / उधार", "balance": "खात्यावर बाकी (₹)",
        "sig_driver": "ड्रायव्हरची सही", "sig_recv": "माल घेणाऱ्याची सही", "sig_plant": "प्लांटतर्फे",
        "note": "1 ब्रास = 100 घनफूट. निव्वळ = भरलेले − रिकामे. ब्रास = निव्वळ (किलो) ÷ 1000 ÷ टन प्रति ब्रास.",
        "made": "crusherdesk.com वरील मोफत नमुना. CrusherDesk हे चलन फोनवरून 30 सेकंदांत छापतं.",
        "inv": "टॅक्स इनव्हॉइस", "bos": "बिल (टॅक्स इनव्हॉइस नाही)",
        "billno": "बिल क्र.", "billdate": "बिलाची तारीख", "billno_n": "बिल क्र.", "billdate_n": "बिलाची तारीख", "grand_n": "बिलाची एकूण रक्कम (₹)", "period": "कालावधी",
        "billto": "ग्राहक", "rgstin": "ग्राहकाचा GSTIN", "state": "राज्य आणि कोड", "pos": "पुरवठ्याचं ठिकाण",
        "deliv": "डिलिव्हरीचा पत्ता (वेगळा असल्यास)",
        "cols": ["क्र.", "चलन क्र.", "तारीख", "गाडी", "माल", "HSN", "प्रमाण", "एकक", "दर (₹)", "करपात्र रक्कम (₹)"],
        "cols_n": ["क्र.", "चलन क्र.", "तारीख", "गाडी", "माल", "प्रमाण", "एकक", "दर (₹)", "रक्कम (₹)"],
        "goods": "मालाची किंमत (₹)", "sub": "करपात्र रक्कम (₹)", "subn": "एकूण", "cgst": "CGST %", "sgst": "SGST %", "igst": "IGST %",
        "freightl": "भाडं (₹)", "royl": "रॉयल्टी (₹)", "grand": "बिलाची एकूण रक्कम (₹)", "words": "अक्षरी रक्कम",
        "rc": "रिव्हर्स चार्जवर कर देय: हो / नाही", "auth": "अधिकृत सही",
        "check": "टॅक्स इनव्हॉइस म्हणून वापरण्याआधी हा नमुना तुमच्या CA कडून तपासून घ्या.",
        "billmade": "crusherdesk.com वरील मोफत नमुना. CrusherDesk तुमच्या चलनांपासून हे बिल काही टॅपमध्ये करतं.",
    },
}


def style(ws, rng, bold=False, size=10, fill=False, align="left", border=True, font="Noto Sans"):
    for row in ws[rng]:
        for c in row:
            c.font = Font(name=font, bold=bold, size=size)
            c.alignment = Alignment(horizontal=align, vertical="center", wrap_text=True)
            if border:
                c.border = BOX
            if fill:
                c.fill = FILL


def setup(ws):
    ws.page_setup.paperSize = ws.PAPERSIZE_A4
    ws.page_setup.orientation = "portrait"
    ws.page_setup.fitToWidth = 1
    ws.page_setup.fitToHeight = 1
    ws.sheet_properties.pageSetUpPr.fitToPage = True
    ws.page_margins = PageMargins(left=0.4, right=0.4, top=0.5, bottom=0.5)
    ws.sheet_view.showGridLines = False


def challan(lang):
    t = L[lang]; f = t["font"]
    wb = Workbook(); ws = wb.active; ws.title = "Challan" if lang == "en" else "चलन"
    setup(ws)
    for col, w in zip("ABCD", [24, 22, 24, 22]):
        ws.column_dimensions[col].width = w
    r = 1
    def merged(text, bold=False, size=10, align="left", fill=False, border=True, h=None):
        nonlocal r
        ws.merge_cells(f"A{r}:D{r}"); ws[f"A{r}"] = text
        style(ws, f"A{r}:D{r}", bold, size, fill, align, border, f)
        if h: ws.row_dimensions[r].height = h
        r += 1
    merged(t["plant"], True, 14, "center", border=False, h=26)
    merged(f'{t["address"]}:', align="center", border=False)
    merged(f'{t["gstin"]}:                    {t["phone"]}:', align="center", border=False)
    merged(t["challan"], True, 12, "center", fill=True, h=22)
    merged(t["copy"], align="center")
    def pairs(a, b, h=20):
        nonlocal r
        ws[f"A{r}"] = a; ws[f"C{r}"] = b
        style(ws, f"A{r}:A{r}", True, font=f, fill=True); style(ws, f"B{r}:B{r}", font=f)
        style(ws, f"C{r}:C{r}", True, font=f, fill=True); style(ws, f"D{r}:D{r}", font=f)
        ws.row_dimensions[r].height = h
        r += 1
        return r - 1
    pairs(t["no"], t["date"]); pairs(t["vehicle"], t["time"]); pairs(t["driver"], t["royalty"])
    # customer and site take full width values
    for lab in (t["customer"], t["site"], t["material"]):
        ws[f"A{r}"] = lab; ws.merge_cells(f"B{r}:D{r}")
        style(ws, f"A{r}:A{r}", True, font=f, fill=True); style(ws, f"B{r}:D{r}", font=f)
        ws.row_dimensions[r].height = 20; r += 1
    g = pairs(t["gross"], t["tpb"]); tr = pairs(t["tare"], t["rate"])
    n = pairs(t["net"], t["amt"]); q = pairs(t["brass"], t["freight"])
    ws[f"B{n}"] = f'=IF(AND(ISNUMBER(B{g}),ISNUMBER(B{tr})),B{g}-B{tr},"")'
    ws[f"B{q}"] = f'=IF(AND(ISNUMBER(B{n}),ISNUMBER(D{g}),D{g}>0),ROUND(B{n}/1000/D{g},3),"")'
    ws[f"D{n}"] = f'=IF(AND(ISNUMBER(B{q}),ISNUMBER(D{tr})),ROUND(B{q}*D{tr},2),"")'
    tot = pairs(t["total"], t["paid"])
    ws[f"B{tot}"] = f'=IF(ISNUMBER(D{n}),D{n}+N(D{q}),"")'
    bal = pairs(t["mode"], t["balance"])
    ws[f"D{bal}"] = f'=IF(ISNUMBER(B{tot}),B{tot}-N(D{tot}),"")'
    for c in (f"B{n}", f"B{q}", f"D{n}", f"B{tot}", f"D{bal}"):
        ws[c].font = Font(name=f, size=10, bold=True)
    r += 1
    ws.row_dimensions[r].height = 46
    for col, lab in (("A", t["sig_driver"]), ("B", t["sig_recv"]), ("D", t["sig_plant"])):
        ws[f"{col}{r+1}"] = lab
        style(ws, f"{col}{r+1}:{col}{r+1}", font=f, border=False, align="center")
        ws[f"{col}{r}"].border = Border(bottom=THIN)
    r += 3
    merged(t["note"], size=8, border=False)
    merged(t["made"], size=8, border=False)
    ws.print_area = f"A1:D{r-1}"
    wb.save(f"{OUT}/crusher-challan-format-{lang}.xlsx")


def bill(lang):
    t = L[lang]; f = t["font"]
    wb = Workbook()
    for idx, gst in enumerate((True, False)):
        ws = wb.active if idx == 0 else wb.create_sheet()
        ws.title = ("GST invoice" if gst else "Non-GST bill") if lang == "en" else ("GST बिल" if gst else "बिगर-GST बिल")
        setup(ws)
        cols = t["cols"] if gst else t["cols_n"]
        widths = [5, 14, 11, 13, 18, 8, 9, 7, 10, 15] if gst else [5, 15, 12, 14, 22, 10, 8, 11, 16]
        letters = "ABCDEFGHIJ"[: len(cols)]
        last = letters[-1]
        for col, w in zip(letters, widths):
            ws.column_dimensions[col].width = w
        r = 1
        def full(text, bold=False, size=10, align="left", fill=False, border=False, h=None):
            nonlocal r
            ws.merge_cells(f"A{r}:{last}{r}"); ws[f"A{r}"] = text
            style(ws, f"A{r}:{last}{r}", bold, size, fill, align, border, f)
            if h: ws.row_dimensions[r].height = h
            r += 1
        full(t["plant"], True, 14, "center", h=26)
        full(f'{t["address"]}:', align="center")
        full(f'{t["gstin"]}:                    {t["phone"]}:' if gst else f'{t["phone"]}:', align="center")
        full(t["inv"] if gst else t["bos"], True, 12, "center", fill=True, border=True, h=22)
        half = len(cols) // 2
        lh, rh = letters[:half], letters[half:]
        def two(a, b):
            nonlocal r
            ws.merge_cells(f"{lh[0]}{r}:{lh[-1]}{r}"); ws[f"{lh[0]}{r}"] = f"{a}:"
            ws.merge_cells(f"{rh[0]}{r}:{rh[-1]}{r}"); ws[f"{rh[0]}{r}"] = f"{b}:" if b else ""
            style(ws, f"A{r}:{last}{r}", font=f)
            ws.row_dimensions[r].height = 20; r += 1
        two(t["billno"] if gst else t["billno_n"], t["billdate"] if gst else t["billdate_n"]); two(t["billto"], t["period"]); two(t["address"], t["deliv"] if gst else "")
        if gst:
            two(t["rgstin"], t["state"]); two(t["pos"], t["rc"])
        r += 1
        head = r
        for col, h in zip(letters, cols):
            ws[f"{col}{r}"] = h
        style(ws, f"A{r}:{last}{r}", True, 9, True, "center", font=f)
        ws.row_dimensions[r].height = 30
        r += 1
        first = r
        qty, rate, val = ("G", "I", "J") if gst else ("F", "H", "I")
        for i in range(15):
            ws[f"A{r}"] = i + 1
            ws[f"{val}{r}"] = f'=IF(AND(ISNUMBER({qty}{r}),ISNUMBER({rate}{r})),ROUND({qty}{r}*{rate}{r},2),"")'
            style(ws, f"A{r}:{last}{r}", size=9, font=f)
            ws[f"A{r}"].alignment = Alignment(horizontal="center")
            ws.row_dimensions[r].height = 18
            r += 1
        lastrow = r - 1
        label_from = letters[-3]
        def total(lab, formula, bold=False):
            nonlocal r
            ws.merge_cells(f"{label_from}{r}:{letters[-2]}{r}")
            ws[f"{label_from}{r}"] = lab; ws[f"{last}{r}"] = formula
            style(ws, f"{label_from}{r}:{last}{r}", bold, 9, font=f)
            ws[f"{label_from}{r}"].fill = FILL
            r += 1
            return r - 1
        lines = f'SUM({val}{first}:{val}{lastrow})'
        if gst:
            # Billed freight is part of the taxable value (docs/spec/calc-posting.md), so it is
            # added before GST; the royalty line carries no GST and is added after it.
            goods = total(t["goods"], f'=IF({lines}=0,"",{lines})')
            fr = total(t["freightl"], "")
            sub = total(
                t["sub"],
                f'=IF(AND(N({last}{goods})=0,N({last}{fr})=0),"",N({last}{goods})+N({last}{fr}))',
                True,
            )
            parts = [f"N({last}{sub})"]
            # rate goes in the cell left of the label block, amount in the last column
            for key in ("cgst", "sgst", "igst"):
                rr = total(t[key], "")
                rc = letters[-4]
                ws[f"{rc}{rr}"].border = BOX
                ws[f"{last}{rr}"] = f'=IF(AND(ISNUMBER({rc}{rr}),ISNUMBER({last}{sub})),ROUND({last}{sub}*{rc}{rr}/100,2),"")'
                parts.append(f"N({last}{rr})")
            ro = total(t["royl"], "")
        else:
            sub = total(t["subn"], f'=IF({lines}=0,"",{lines})', True)
            parts = [f"N({last}{sub})"]
            fr = total(t["freightl"], ""); ro = total(t["royl"], "")
            parts.append(f"N({last}{fr})")
        parts.append(f"N({last}{ro})")
        total(t["grand"] if gst else t["grand_n"], f'=IF(ISNUMBER({last}{sub}),' + "+".join(parts) + ',"")', True)
        r += 1
        full(f'{t["words"]}:', border=True, h=22)
        r += 2
        ws.merge_cells(f"{rh[0]}{r}:{last}{r}"); ws[f"{rh[0]}{r}"] = t["auth"]
        style(ws, f"{rh[0]}{r}:{last}{r}", font=f, align="center")
        for col in rh:
            ws[f"{col}{r-1}"].border = Border(bottom=THIN)
        ws.row_dimensions[r - 1].height = 40
        r += 2
        if gst:
            full(t["check"], size=8)
        full(t["billmade"], size=8)
        ws.print_area = f"A1:{last}{r-1}"
    wb.save(f"{OUT}/crusher-bill-format-{lang}.xlsx")


for lang in ("en", "mr"):
    challan(lang); bill(lang)
print("done")
