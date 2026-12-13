// Feature pages: one per buyer search (challan software, billing, weighbridge and so on).
// Same rule as copy.ts: every claim matches what CrusherDesk does today (docs/spec/*), no prices,
// no testimonials. Add a page by adding an entry here, a route in routes.ts and two page files.
import type { Lang } from "./copy.ts";

export interface FeatureCopy {
  htmlLang: string;
  title: string;
  description: string;
  crumb: string;
  home: string;
  // slipCaption shows under the printed challan; heroAlt describes a screenshot instead.
  hero: { title: string; body: string; primary: string; slipCaption?: string; heroAlt?: string };
  points: { title: string; items: { problem: string; answer: string }[] };
  faq: { title: string; items: { q: string; a: string }[] };
  cta: { title: string; body: string; button: string; message: string };
  // Free format pages: files in public/formats, shown as download cards in the hero.
  downloads?: { kind: "xlsx" | "pdf"; title: string; note: string; label: string; href: string }[];
}

const challanEn: FeatureCopy = {
  htmlLang: "en-IN",
  title: "Stone crusher challan software with Marathi printing | CrusherDesk",
  description:
    "Print stone crusher delivery challans in Marathi or English from an Android phone on a Bluetooth thermal printer, even offline. A trip takes under 30 seconds.",
  crumb: "Challan software",
  home: "Home",
  hero: {
    title: "Challan software for stone crushers",
    body: "Your operator weighs the truck and prints a delivery challan in Marathi or English from an Android phone and a Bluetooth printer. No computer in the cabin, and no internet needed at the gate.",
    primary: "Book a demo on WhatsApp",
    slipCaption: "A real challan, laid out by CrusherDesk for an 80 mm printer.",
  },
  points: {
    title: "What you get at the gate",
    items: [
      {
        problem: "Marathi that prints right",
        answer:
          "Every challan prints as an image, so Devanagari comes out correctly even on a cheap 58 mm printer that has no Marathi font.",
      },
      {
        problem: "Any Bluetooth thermal printer",
        answer:
          "80 mm or 58 mm, any printer that speaks ESC/POS, which is most of them. The phone remembers the printer and reconnects on its own.",
      },
      {
        problem: "Works when the network doesn't",
        answer:
          "Trips save and challans print with no signal. Challan numbers come from a block reserved for that phone, so two phones never print the same number.",
      },
      {
        problem: "Four taps to a challan",
        answer:
          "Vehicle, customer, material, weight. Tare, customer and material fill in from that vehicle's last trip, and net and brass are worked out as you type.",
      },
      {
        problem: "Everything on one slip",
        answer:
          "Plant name, challan number, date, vehicle, customer, material, quantity, rate, amount, gross, tare and net weight, payment, a QR code and a line for the receiver's signature.",
      },
      {
        problem: "Rates stay off the cabin phone",
        answer:
          "Turn on Hide Money for an operator and rates and amounts disappear from their screen and from the challans they print.",
      },
      {
        problem: "A reprint can't pass as an original",
        answer:
          "A second print is stamped DUPLICATE. Edits after printing are flagged to the owner and kept in the history.",
      },
    ],
  },
  faq: {
    title: "Challan questions",
    items: [
      {
        q: "Do I need a computer at the weighbridge?",
        a: "No. The cabin runs on an Android phone and a Bluetooth printer. The owner can use the same app or any browser.",
      },
      {
        q: "What happens if the printer is off?",
        a: "The trip is saved anyway and marked not printed, so you can print it when the printer is back.",
      },
      {
        q: "Can the challan be in English?",
        a: "Yes. Challans print in the plant's language, Marathi or English, and each person picks their own language in the app.",
      },
      {
        q: "Can I keep my existing customers, vehicles and rates?",
        a: "Yes. Send us your list in Excel and we import customers, vehicles, materials and rates before you start.",
      },
      {
        q: "Can I reprint a challan?",
        a: "Yes. A reprint is stamped DUPLICATE, so it can't pass as the original.",
      },
      {
        q: "What if a customer brings the signed challan back days later?",
        a: "Look it up by challan number, mark it signed and add a photo of it. The trip keeps its original date and number.",
      },
    ],
  },
  cta: {
    title: "See a challan print with your own trucks",
    body: "We'll set up a demo with your materials, rates and a few of your customers, and print a challan the way it would come out at your gate.",
    button: "Book a demo on WhatsApp",
    message: "Hi, I run a stone crusher and would like to see CrusherDesk's challan printing.",
  },
};

const challanMr: FeatureCopy = {
  htmlLang: "mr",
  title: "स्टोन क्रशरसाठी चलन सॉफ्टवेअर, मराठी प्रिंटसह | CrusherDesk",
  description:
    "अँड्रॉइड फोन आणि कोणत्याही ब्लूटूथ थर्मल प्रिंटरवर स्टोन क्रशरचं डिलिव्हरी चलन मराठी किंवा इंग्रजीत छापा, इंटरनेट नसतानाही. एक ट्रिप ३० सेकंदांच्या आत.",
  crumb: "चलन सॉफ्टवेअर",
  home: "मुख्य पान",
  hero: {
    title: "स्टोन क्रशरसाठी चलन सॉफ्टवेअर",
    body: "ऑपरेटर ट्रकचं वजन करतो आणि अँड्रॉइड फोन व ब्लूटूथ प्रिंटरवरून मराठी किंवा इंग्रजीत डिलिव्हरी चलन छापतो. केबिनमध्ये कॉम्प्युटर नको, आणि गेटवर इंटरनेटही नको.",
    primary: "WhatsApp वर डेमो बुक करा",
    slipCaption: "CrusherDesk ने 80 मिमी प्रिंटरसाठी तयार केलेलं खरं चलन.",
  },
  points: {
    title: "गेटवर काय मिळतं",
    items: [
      {
        problem: "मराठी अक्षरं बरोबर छापली जातात",
        answer:
          "प्रत्येक चलन चित्ररूपात छापलं जातं, त्यामुळे मराठी फॉन्ट नसलेल्या स्वस्त 58 मिमी प्रिंटरवरही अक्षरं बरोबर येतात.",
      },
      {
        problem: "कोणताही ब्लूटूथ थर्मल प्रिंटर",
        answer:
          "80 मिमी किंवा 58 मिमी, ESC/POS चालणारा कोणताही प्रिंटर, म्हणजे बहुतेक सगळे. फोन प्रिंटर लक्षात ठेवतो आणि आपोआप जोडतो.",
      },
      {
        problem: "नेटवर्क नसलं तरी काम चालू",
        answer:
          "सिग्नल नसतानाही ट्रिप सेव्ह होते आणि चलन छापलं जातं. चलन क्रमांक त्या फोनसाठी राखून ठेवलेल्या गटातून येतात, त्यामुळे दोन फोनवर एकच क्रमांक कधीच छापला जात नाही.",
      },
      {
        problem: "चार टॅपमध्ये चलन",
        answer:
          "गाडी, ग्राहक, माल, वजन. टेअर, ग्राहक आणि माल त्या गाडीच्या मागच्या ट्रिपमधून भरले जातात, आणि नेट वजन व ब्रास टाइप करताच मोजले जातात.",
      },
      {
        problem: "एकाच चलनावर सगळं",
        answer:
          "प्लांटचं नाव, चलन क्रमांक, तारीख, गाडी, ग्राहक, माल, प्रमाण, दर, रक्कम, ग्रॉस, टेअर आणि नेट वजन, पेमेंट, QR कोड आणि घेणाऱ्याच्या सहीची जागा.",
      },
      {
        problem: "केबिनच्या फोनवर दर दिसत नाहीत",
        answer: "ऑपरेटरसाठी Hide Money चालू केलं की दर आणि रक्कम त्याच्या स्क्रीनवरून आणि त्याने छापलेल्या चलनावरून गायब.",
      },
      {
        problem: "दुसरी प्रत मूळ प्रत म्हणून चालत नाही",
        answer:
          "दुसऱ्यांदा छापलेल्या चलनावर DUPLICATE असा शिक्का येतो. छापल्यानंतर केलेले बदल मालकाला दिसतात आणि इतिहासात राहतात.",
      },
    ],
  },
  faq: {
    title: "चलनाबद्दलचे प्रश्न",
    items: [
      {
        q: "वजनकाट्यावर कॉम्प्युटर लागतो का?",
        a: "नाही. केबिनचं काम अँड्रॉइड फोन आणि ब्लूटूथ प्रिंटरवर चालतं. मालक तेच ॲप किंवा कोणताही ब्राउझर वापरू शकतो.",
      },
      {
        q: "प्रिंटर बंद असेल तर काय होतं?",
        a: "ट्रिप तरीही सेव्ह होते आणि 'छापलं नाही' अशी खूण होते, त्यामुळे प्रिंटर सुरू झाल्यावर छापता येतं.",
      },
      {
        q: "चलन इंग्रजीत छापता येतं का?",
        a: "हो. चलन प्लांटच्या भाषेत, मराठी किंवा इंग्रजीत छापलं जातं, आणि ॲपमध्ये प्रत्येकजण आपली भाषा निवडतो.",
      },
      {
        q: "आमचे जुने ग्राहक, गाड्या आणि दर ठेवता येतात का?",
        a: "हो. तुमची यादी Excel मध्ये पाठवा, आम्ही सुरुवातीपूर्वी ग्राहक, गाड्या, माल आणि दर आयात करतो.",
      },
      {
        q: "चलन पुन्हा छापता येतं का?",
        a: "हो. पुन्हा छापलेल्या चलनावर DUPLICATE असा शिक्का येतो, त्यामुळे ते मूळ चलन म्हणून खपत नाही.",
      },
      {
        q: "ग्राहकाने सही केलेलं चलन काही दिवसांनी परत आणलं तर?",
        a: "चलन क्रमांकाने ते शोधा, सही झाल्याची नोंद करा आणि त्याचा फोटो जोडा. ट्रिपची मूळ तारीख आणि क्रमांक तसेच राहतात.",
      },
    ],
  },
  cta: {
    title: "तुमच्याच गाड्यांसह चलन छापून पाहा",
    body: "तुमचा माल, दर आणि काही ग्राहक घेऊन आम्ही डेमो तयार करतो, आणि तुमच्या गेटवर चलन जसं छापलं जाईल तसं छापून दाखवतो.",
    button: "WhatsApp वर डेमो बुक करा",
    message: "नमस्कार, माझा स्टोन क्रशर आहे. मला CrusherDesk चं चलन प्रिंटिंग पाहायचं आहे.",
  },
};

const billingEn: FeatureCopy = {
  htmlLang: "en-IN",
  title: "Billing software for stone crushers: GST and non-GST bills | CrusherDesk",
  description:
    "Turn a customer's challans into one monthly bill. GST and non-GST bills keep their own numbering, and a trip can't be billed twice.",
  crumb: "Billing software",
  home: "Home",
  hero: {
    title: "Billing software for stone crushers",
    body: "Pick the customer and the period, and the trips you already recorded at the gate become one bill. No retyping challans into a spreadsheet at month end.",
    primary: "Book a demo on WhatsApp",
    heroAlt: "CrusherDesk billing and invoices list with two issued bills",
  },
  points: {
    title: "How billing works",
    items: [
      {
        problem: "Bills from challans you already have",
        answer:
          "Choose a customer, a plant and a date range. Every printed trip in that range that isn't billed yet becomes a line on the bill.",
      },
      {
        problem: "GST and non-GST kept apart",
        answer:
          "GST trips go on a tax invoice and non-GST trips on a separate bill, each with its own numbering. The two never mix on one document.",
      },
      {
        problem: "The bill always adds up",
        answer:
          "The bill total equals the trips on it, which equals what the customer's ledger shows. Nothing is worked out a second time.",
      },
      {
        problem: "No trip billed twice",
        answer:
          "A trip that's already on a bill can't go on another one, even if two people bill at the same moment.",
      },
      {
        problem: "Freight and royalty as their own lines",
        answer:
          "Freight you charge the customer and a royalty line, where your plant adds one, show as separate lines under each trip.",
      },
      {
        problem: "Old trips keep their rates",
        answer:
          "Changing a rate or a GST rate later doesn't reprice trips already saved, so a bill shows what was agreed at the gate.",
      },
      {
        problem: "GSTIN checks",
        answer:
          "A tax invoice needs your plant's address and a valid GSTIN. If a customer has no GSTIN, you're warned and the bill goes out without one.",
      },
    ],
  },
  faq: {
    title: "Billing questions",
    items: [
      {
        q: "Can I make one bill for a whole month?",
        a: "Yes. Pick the customer and the date range, and every unbilled trip in it goes on the bill.",
      },
      {
        q: "What if the customer paid cash at the gate?",
        a: "The bill shows the full amount. The cash is already credited in the customer's ledger, so their balance stays right.",
      },
      {
        q: "Can I cancel a bill?",
        a: "Yes, on the bill's own date. The number stays used and its trips go back to unbilled, ready for a new bill.",
      },
      {
        q: "Can my accountant work with this?",
        a: "Yes. Reports like daily sales, dues and the royalty register download as an Excel workbook your CA can open.",
      },
      {
        q: "Can one trip end up on two bills?",
        a: "No. Once a trip is on a bill it's locked, so it can't be billed a second time.",
      },
      {
        q: "What if the GST rate on a material changes mid-month?",
        a: "Each trip keeps the rate it was made with, so one bill can carry lines at different rates and still add up to its trips.",
      },
    ],
  },
  cta: {
    title: "See a month's bill made from your own trips",
    body: "We'll set up a demo with your materials, rates and a few of your customers, and make a bill the way you would at month end.",
    button: "Book a demo on WhatsApp",
    message: "Hi, I run a stone crusher and would like to see CrusherDesk's billing.",
  },
};

const billingMr: FeatureCopy = {
  htmlLang: "mr",
  title: "स्टोन क्रशरसाठी बिलिंग सॉफ्टवेअर: GST आणि बिगर-GST बिलं | CrusherDesk",
  description:
    "ग्राहकाच्या चलनांपासून एक मासिक बिल तयार करा. GST आणि बिगर-GST बिलांचे क्रमांक वेगळे, एक ट्रिप दोनदा बिलात जात नाही, आणि बिलाची बेरीज नेहमी ट्रिप्सशी जुळते.",
  crumb: "बिलिंग सॉफ्टवेअर",
  home: "मुख्य पान",
  hero: {
    title: "स्टोन क्रशरसाठी बिलिंग सॉफ्टवेअर",
    body: "ग्राहक आणि कालावधी निवडा, आणि गेटवर नोंदलेल्या ट्रिप्सचं एक बिल तयार होतं. महिनाअखेरीस चलनं पुन्हा टाइप करायची गरज नाही.",
    primary: "WhatsApp वर डेमो बुक करा",
    heroAlt: "CrusherDesk मधील बिलं आणि इनव्हॉइसची यादी, दोन बिलांसह",
  },
  points: {
    title: "बिलिंग कसं होतं",
    items: [
      {
        problem: "आधीच्या चलनांपासून बिल",
        answer:
          "ग्राहक, प्लांट आणि तारखांचा कालावधी निवडा. त्या कालावधीतली छापलेली पण बिल न झालेली प्रत्येक ट्रिप बिलात येते.",
      },
      {
        problem: "GST आणि बिगर-GST वेगळे",
        answer:
          "GST ट्रिप्स टॅक्स इनव्हॉइसवर आणि बिगर-GST ट्रिप्स वेगळ्या बिलावर, प्रत्येकाचे क्रमांक वेगळे. दोन्ही एकाच बिलात कधीच मिसळत नाहीत.",
      },
      {
        problem: "बिलाची बेरीज नेहमी जुळते",
        answer:
          "बिलाची एकूण रक्कम त्यावरच्या ट्रिप्सइतकीच, आणि ग्राहकाच्या खात्यात दिसते तितकीच. काहीही पुन्हा मोजलं जात नाही.",
      },
      {
        problem: "एक ट्रिप दोनदा बिलात नाही",
        answer: "एका बिलात गेलेली ट्रिप दुसऱ्या बिलात जात नाही, दोन जणांनी एकाच वेळी बिल केलं तरीही.",
      },
      {
        problem: "भाडं आणि रॉयल्टी वेगळ्या ओळीत",
        answer: "ग्राहकाकडून घेतलेलं भाडं आणि तुमच्या प्लांटने लावलेली रॉयल्टी प्रत्येक ट्रिपखाली वेगळ्या ओळीत दिसते.",
      },
      {
        problem: "जुन्या ट्रिप्सचे दर तसेच",
        answer:
          "नंतर दर किंवा GST दर बदलला तरी सेव्ह झालेल्या ट्रिप्सचे दर बदलत नाहीत, त्यामुळे बिलावर गेटवर ठरलेलाच दर येतो.",
      },
      {
        problem: "GSTIN तपासणी",
        answer:
          "टॅक्स इनव्हॉइससाठी प्लांटचा पत्ता आणि वैध GSTIN लागतो. ग्राहकाचा GSTIN नसेल तर सूचना मिळते आणि बिल GSTIN शिवाय जातं.",
      },
    ],
  },
  faq: {
    title: "बिलिंगबद्दलचे प्रश्न",
    items: [
      {
        q: "पूर्ण महिन्याचं एक बिल करता येतं का?",
        a: "हो. ग्राहक आणि तारखांचा कालावधी निवडा, त्यातली बिल न झालेली प्रत्येक ट्रिप बिलात येते.",
      },
      {
        q: "ग्राहकाने गेटवरच रोख दिली असेल तर?",
        a: "बिलावर पूर्ण रक्कम दिसते. रोख रक्कम ग्राहकाच्या खात्यात आधीच जमा झालेली असते, त्यामुळे बाकी बरोबर राहते.",
      },
      {
        q: "बिल रद्द करता येतं का?",
        a: "हो, बिलाच्या तारखेच्या दिवशीच. क्रमांक वापरलेलाच राहतो आणि त्यातल्या ट्रिप्स पुन्हा बिल न झालेल्या होतात.",
      },
      {
        q: "आमच्या CA ना याचा उपयोग होतो का?",
        a: "हो. रोजची विक्री, थकबाकी आणि रॉयल्टी रजिस्टरसारखे रिपोर्ट्स Excel वर्कबुकमध्ये डाउनलोड होतात, जे तुमचे CA उघडू शकतात.",
      },
      {
        q: "एकच ट्रिप दोन बिलांवर येऊ शकते का?",
        a: "नाही. ट्रिप एका बिलावर आली की ती लॉक होते, त्यामुळे तिचं दुसऱ्यांदा बिल होत नाही.",
      },
      {
        q: "महिन्याच्या मध्येच मालाचा GST दर बदलला तर?",
        a: "प्रत्येक ट्रिप ज्या दराने झाली तोच दर ठेवते, त्यामुळे एका बिलावर वेगवेगळ्या दरांच्या ओळी येऊ शकतात आणि बेरीज ट्रिपशी जुळते.",
      },
    ],
  },
  cta: {
    title: "तुमच्याच ट्रिप्सपासून महिन्याचं बिल करून पाहा",
    body: "तुमचा माल, दर आणि काही ग्राहक घेऊन आम्ही डेमो तयार करतो, आणि महिनाअखेरीस जसं बिल कराल तसं करून दाखवतो.",
    button: "WhatsApp वर डेमो बुक करा",
    message: "नमस्कार, माझा स्टोन क्रशर आहे. मला CrusherDesk चं बिलिंग पाहायचं आहे.",
  },
};

const tripEn: FeatureCopy = {
  htmlLang: "en-IN",
  title: "Weighbridge trip entry app for stone crushers | CrusherDesk",
  description:
    "Record every truck at the weighbridge in four taps on an Android phone. Net weight and brass are worked out as you type, and it works without internet.",
  crumb: "Trip entry",
  home: "Home",
  hero: {
    title: "Weighbridge trip entry for stone crushers, in four taps",
    body: "Vehicle, customer, material, weight. Everything else fills in from that vehicle's last trip, so the truck is weighed, billed and out of the gate in under 30 seconds.",
    primary: "Book a demo on WhatsApp",
    heroAlt: "Trips list with challan numbers, vehicles, customers and totals",
  },
  points: {
    title: "What the cabin app does",
    items: [
      {
        problem: "Regular trucks are one tap away",
        answer:
          "The last eight vehicles show as buttons, with their tare weight already filled in. A new vehicle can be typed in on the spot.",
      },
      {
        problem: "Customer and material are ready",
        answer: "Both come from that vehicle's last trip. The operator changes only what's different today.",
      },
      {
        problem: "Net and brass worked out as you type",
        answer:
          "Type the gross weight and CrusherDesk takes off the tare and converts to brass at that material's tons-per-brass.",
      },
      {
        problem: "Read the weighbridge slip from a photo",
        answer:
          "Photograph the weighbridge slip and CrusherDesk reads the weights once the photo uploads. A person confirms them before they count.",
      },
      {
        problem: "No weighbridge? Brass-only plants work too",
        answer:
          "In a brass-only plant the quantity comes from the vehicle's capacity. If the operator changes it for a part load, the owner sees it flagged.",
      },
      {
        problem: "Two materials, one challan",
        answer: "A truck carrying two materials gets two lines on one challan with one total.",
      },
      {
        problem: "Mistakes get caught at the gate",
        answer:
          "The same vehicle, customer and material within 20 minutes brings a duplicate warning, and a customer over their credit limit gets a warning or a stop.",
      },
      {
        problem: "Keeps going without internet",
        answer:
          "Trips save and print with no signal, with challan numbers from a block kept for that phone. They go up on their own when the network is back.",
      },
    ],
  },
  faq: {
    title: "Trip entry questions",
    items: [
      {
        q: "Does it connect to my weighbridge?",
        a: "Not directly today. The operator types the weight from the weighbridge display, or photographs the slip and CrusherDesk reads it.",
      },
      {
        q: "What if a trip was entered wrong?",
        a: "The person who made it can edit it before the day is closed. The edit is flagged to the owner, and a reprint is stamped DUPLICATE.",
      },
      {
        q: "Which phone do we need in the cabin?",
        a: "Any Android phone and a Bluetooth thermal printer. The owner can use the same app or a browser.",
      },
      {
        q: "We don't have a weighbridge. Can we still use it?",
        a: "Yes. A plant can run in brass-only mode, where the operator enters the load in brass instead of weighing it. If a truck goes out part-loaded, the brass can be changed for that trip, and the change is flagged to the owner.",
      },
      {
        q: "What if the same truck gets entered twice by mistake?",
        a: "CrusherDesk warns the operator when the same vehicle, customer and material come up again within 20 minutes.",
      },
      {
        q: "Can one truck carry two materials?",
        a: "Yes. Both go on the same challan as two lines, with one total.",
      },
    ],
  },
  cta: {
    title: "Watch a trip go through with your own trucks",
    body: "We'll set up a demo with your vehicles, materials and rates, and run a few trips the way your operator would.",
    button: "Book a demo on WhatsApp",
    message: "Hi, I run a stone crusher and would like to see CrusherDesk's trip entry.",
  },
};

const tripMr: FeatureCopy = {
  htmlLang: "mr",
  title: "स्टोन क्रशरसाठी वजन काटा ट्रिप नोंद ॲप | CrusherDesk",
  description:
    "प्रत्येक गाडीची नोंद Android फोनवर चार टॅपमध्ये. वजन टाकताच नेट वजन आणि ब्रास तयार, एका चलनावर दोन माल, आणि इंटरनेट नसतानाही काम चालू.",
  crumb: "ट्रिप नोंद",
  home: "मुख्य पान",
  hero: {
    title: "स्टोन क्रशरच्या वजन काट्यावर चार टॅपमध्ये ट्रिपची नोंद",
    body: "गाडी, ग्राहक, माल, वजन. बाकी सगळं त्या गाडीच्या मागच्या ट्रिपमधून भरतं, त्यामुळे गाडीचं वजन, चलन आणि गेटबाहेर, सगळं 30 सेकंदांत.",
    primary: "WhatsApp वर डेमो बुक करा",
    heroAlt: "चलन क्रमांक, गाड्या, ग्राहक आणि रक्कम असलेली ट्रिप्सची यादी",
  },
  points: {
    title: "केबिन ॲप काय करतं",
    items: [
      {
        problem: "नेहमीच्या गाड्या एका टॅपवर",
        answer: "शेवटच्या आठ गाड्या बटणांच्या रूपात दिसतात, त्यांचं टेअर वजन आधीच भरलेलं. नवीन गाडी जागेवरच टाइप करता येते.",
      },
      {
        problem: "ग्राहक आणि माल तयार",
        answer: "दोन्ही त्या गाडीच्या मागच्या ट्रिपमधून येतात. ऑपरेटर फक्त आज जे वेगळं आहे तेच बदलतो.",
      },
      {
        problem: "टाइप करताच नेट आणि ब्रास",
        answer: "ग्रॉस वजन टाका, CrusherDesk टेअर वजा करतं आणि त्या मालाच्या टन-प्रति-ब्रासने ब्रास काढतं.",
      },
      {
        problem: "वजन काट्याची पावती फोटोवरून",
        answer:
          "वजन काट्याच्या पावतीचा फोटो घ्या, फोटो अपलोड झाल्यावर CrusherDesk वजन वाचतं. ते मोजण्याआधी एक व्यक्ती तपासून पक्कं करते.",
      },
      {
        problem: "वजन काटा नाही? फक्त ब्रासवर चालणारे प्लांटही",
        answer:
          "फक्त ब्रासवर चालणाऱ्या प्लांटमध्ये प्रमाण गाडीच्या क्षमतेवरून येतं. अर्ध्या लोडसाठी ऑपरेटरने बदललं तर मालकाला ते वेगळं दिसतं.",
      },
      {
        problem: "दोन माल, एक चलन",
        answer: "एका गाडीत दोन माल असतील तर एका चलनावर दोन ओळी आणि एकच एकूण रक्कम.",
      },
      {
        problem: "चुका गेटवरच पकडल्या जातात",
        answer:
          "तीच गाडी, तोच ग्राहक आणि तोच माल 20 मिनिटांत पुन्हा आला तर डुप्लिकेटची सूचना येते, आणि क्रेडिट मर्यादा ओलांडलेल्या ग्राहकाला सूचना किंवा थांबा.",
      },
      {
        problem: "इंटरनेट नसतानाही चालू",
        answer:
          "सिग्नल नसतानाही ट्रिप सेव्ह होते आणि छापते, त्या फोनसाठी राखलेल्या क्रमांकांतून चलन क्रमांक येतो. नेटवर्क आल्यावर सगळं आपोआप वर जातं.",
      },
    ],
  },
  faq: {
    title: "ट्रिप नोंदीबद्दलचे प्रश्न",
    items: [
      {
        q: "हे माझ्या वजन काट्याला जोडता येतं का?",
        a: "सध्या थेट नाही. ऑपरेटर वजन काट्याच्या डिस्प्लेवरून वजन टाइप करतो, किंवा पावतीचा फोटो घेतो आणि CrusherDesk ते वाचतं.",
      },
      {
        q: "ट्रिप चुकीची नोंदली गेली तर?",
        a: "ज्याने नोंद केली तो दिवस बंद होण्याआधी ती दुरुस्त करू शकतो. हा बदल मालकाला दिसतो, आणि पुन्हा छापलेल्या चलनावर DUPLICATE शिक्का येतो.",
      },
      {
        q: "केबिनमध्ये कोणता फोन लागतो?",
        a: "कोणताही Android फोन आणि ब्लूटूथ थर्मल प्रिंटर. मालक तेच ॲप किंवा ब्राउझर वापरू शकतात.",
      },
      {
        q: "आमच्याकडे वजन काटा नाही. तरीही वापरता येईल का?",
        a: "हो. प्लांट फक्त-ब्रास पद्धतीत चालवता येतो, जिथे ऑपरेटर वजन न करता माल ब्रासमध्ये टाकतो. ट्रक अर्धवट भरून गेला तर त्या ट्रिपचा ब्रास बदलता येतो, आणि हा बदल मालकाला दिसतो.",
      },
      {
        q: "एकच ट्रक चुकून दोनदा नोंदला गेला तर?",
        a: "तीच गाडी, तोच ग्राहक आणि तोच माल 20 मिनिटांच्या आत पुन्हा आला तर CrusherDesk ऑपरेटरला सावध करतो.",
      },
      {
        q: "एका ट्रकमध्ये दोन प्रकारचा माल असेल तर?",
        a: "चालतो. दोन्ही एकाच चलनावर दोन ओळींमध्ये येतात, आणि एकूण रक्कम एकच.",
      },
    ],
  },
  cta: {
    title: "तुमच्याच गाड्यांनी ट्रिप होताना पाहा",
    body: "तुमच्या गाड्या, माल आणि दर घेऊन आम्ही डेमो तयार करतो, आणि तुमचा ऑपरेटर करेल तशा काही ट्रिप्स करून दाखवतो.",
    button: "WhatsApp वर डेमो बुक करा",
    message: "नमस्कार, माझा स्टोन क्रशर आहे. मला CrusherDesk ची ट्रिप नोंद पाहायची आहे.",
  },
};

const ledgerEn: FeatureCopy = {
  htmlLang: "en-IN",
  title: "Customer dues and udhari ledger for stone crushers | CrusherDesk",
  description:
    "Every trip and payment lands in the customer's ledger as it's saved. Set credit limits and days, see who is overdue, and share a PDF statement in two taps.",
  crumb: "Customer ledger",
  home: "Home",
  hero: {
    title: "Stone crusher customer dues that keep themselves up to date",
    body: "Every trip and payment lands in the customer's ledger the moment it's saved, at the gate or in the office. No end-of-day copying from the challan book into the udhari register.",
    primary: "Book a demo on WhatsApp",
    heroAlt: "Customer ledger with trips, payments and running balance",
  },
  points: {
    title: "How dues are kept",
    items: [
      {
        problem: "Trips and payments post on their own",
        answer:
          "A trip adds to what the customer owes and a payment takes it off, with a running balance you can trust.",
      },
      {
        problem: "Part paid at the gate",
        answer:
          "If the customer pays part of the amount at the gate, that payment is credited and only the rest stays on their account.",
      },
      {
        problem: "Credit limits and credit days",
        answer:
          "Set a limit and the days of credit for each customer. When they go over, the operator gets a warning, or the trip is stopped unless the owner or a partner allows it.",
      },
      {
        problem: "Who is overdue, and for how long",
        answer:
          "The dues report splits each customer's balance by age, from 0 to 30 days up to over a year, and the dashboard shows the longest overdue.",
      },
      {
        problem: "Advances handled",
        answer:
          "A customer who pays more than they owe has an advance, which is used up against their next trips.",
      },
      {
        problem: "Statements in two taps",
        answer:
          "Share a PDF statement with the customer's trips, payments and running balance for any period.",
      },
      {
        problem: "Old udhari comes with you",
        answer:
          "Each customer's old dues go in as opening balances when we set you up, so nothing from the old register is lost.",
      },
    ],
  },
  faq: {
    title: "Ledger questions",
    items: [
      {
        q: "Can the cabin operator see what customers owe?",
        a: "Only if you want. With Hide Money on, the operator sees only a status for each customer, fine, warning or blocked, never the amount.",
      },
      {
        q: "What if a payment went to the wrong customer?",
        a: "Delete it and enter it again under the right customer. Both steps are kept in the history.",
      },
      {
        q: "Can I see dues for every plant together?",
        a: "Yes. The owner's dashboard shows dues for one plant or all of them.",
      },
      {
        q: "Can I bring in what customers already owe?",
        a: "Yes. Enter each customer's old dues with their due dates, or an advance they've already paid, so the age of every due is counted from the right date.",
      },
      {
        q: "How do I see how old the dues are?",
        a: "Dues are grouped by age: 0 to 30, 31 to 60, 61 to 90, 91 to 180, 181 to 365 and over 365 days. A payment clears the oldest dues first.",
      },
      {
        q: "What if a customer pays more than they owe?",
        a: "The extra is kept as an advance and is used up against their next trips on its own.",
      },
    ],
  },
  cta: {
    title: "See your own customers' dues in CrusherDesk",
    body: "Send us your customer list and old balances, and we'll show you a ledger with your real names and a few of your trips.",
    button: "Book a demo on WhatsApp",
    message: "Hi, I run a stone crusher and would like to see CrusherDesk's customer ledger.",
  },
};

const ledgerMr: FeatureCopy = {
  htmlLang: "mr",
  title: "स्टोन क्रशरसाठी ग्राहक उधारी आणि खातेवही | CrusherDesk",
  description:
    "प्रत्येक ट्रिप आणि जमा रक्कम सेव्ह होताच ग्राहकाच्या खात्यात. क्रेडिट मर्यादा आणि दिवस ठरवा, थकबाकीदार पाहा, आणि दोन टॅपमध्ये PDF स्टेटमेंट पाठवा.",
  crumb: "ग्राहक खाते",
  home: "मुख्य पान",
  hero: {
    title: "स्टोन क्रशरसाठी आपोआप अपडेट होणारी ग्राहकांची उधारी",
    body: "प्रत्येक ट्रिप आणि जमा रक्कम सेव्ह होताच ग्राहकाच्या खात्यात जाते, गेटवर असो वा ऑफिसमध्ये. दिवसाअखेरीस चलन वहीतून उधारी वहीत लिहायची गरज नाही.",
    primary: "WhatsApp वर डेमो बुक करा",
    heroAlt: "ट्रिप्स, जमा पैसे आणि चालू शिल्लक असलेलं ग्राहकाचं खातं",
  },
  points: {
    title: "उधारी कशी ठेवली जाते",
    items: [
      {
        problem: "ट्रिप आणि जमा आपोआप नोंद",
        answer: "ट्रिपने ग्राहकाची बाकी वाढते आणि जमा रकमेने कमी होते, आणि चालू शिल्लक नेहमी बरोबर राहते.",
      },
      {
        problem: "गेटवर काही रक्कम दिली तर",
        answer: "ग्राहकाने गेटवर काही रक्कम दिली तर ती जमा होते आणि फक्त उरलेली रक्कम खात्यावर राहते.",
      },
      {
        problem: "क्रेडिट मर्यादा आणि दिवस",
        answer:
          "प्रत्येक ग्राहकासाठी मर्यादा आणि उधारीचे दिवस ठरवा. मर्यादा ओलांडली की ऑपरेटरला सूचना येते, किंवा मालक किंवा भागीदाराने परवानगी दिल्याशिवाय ट्रिप थांबते.",
      },
      {
        problem: "कोण किती दिवस थकबाकीदार",
        answer:
          "उधारी रिपोर्ट प्रत्येक ग्राहकाची बाकी दिवसांनुसार दाखवतो, 0 ते 30 दिवसांपासून वर्षापेक्षा जास्तपर्यंत, आणि डॅशबोर्डवर सर्वात जुने थकबाकीदार दिसतात.",
      },
      {
        problem: "आगाऊ रक्कमही सांभाळली जाते",
        answer: "ग्राहकाने बाकीपेक्षा जास्त पैसे दिले तर ती आगाऊ रक्कम होते आणि पुढच्या ट्रिप्सवर वापरली जाते.",
      },
      {
        problem: "दोन टॅपमध्ये स्टेटमेंट",
        answer: "कोणत्याही कालावधीसाठी ग्राहकाच्या ट्रिप्स, जमा रक्कम आणि चालू शिल्लक असलेलं PDF स्टेटमेंट पाठवा.",
      },
      {
        problem: "जुनी उधारीही सोबत",
        answer:
          "सुरुवात करताना प्रत्येक ग्राहकाची जुनी बाकी सुरुवातीची शिल्लक म्हणून भरली जाते, त्यामुळे जुन्या वहीतलं काही हरवत नाही.",
      },
    ],
  },
  faq: {
    title: "खात्याबद्दलचे प्रश्न",
    items: [
      {
        q: "केबिनमधल्या ऑपरेटरला ग्राहकाची बाकी दिसते का?",
        a: "तुम्हाला हवं असेल तरच. Hide Money चालू असेल तर ऑपरेटरला प्रत्येक ग्राहकाची फक्त स्थिती दिसते, ठीक, सूचना किंवा थांबवलेला, रक्कम कधीच नाही.",
      },
      {
        q: "पैसे चुकीच्या ग्राहकाच्या नावावर गेले तर?",
        a: "ती नोंद काढून योग्य ग्राहकाच्या नावावर पुन्हा करा. दोन्ही बदल इतिहासात राहतात.",
      },
      {
        q: "सगळ्या प्लांटची उधारी एकत्र पाहता येते का?",
        a: "हो. मालकाच्या डॅशबोर्डवर एका प्लांटची किंवा सगळ्या प्लांटची उधारी दिसते.",
      },
      {
        q: "ग्राहकांची आधीची उधारी आणता येईल का?",
        a: "हो. प्रत्येक ग्राहकाची जुनी उधारी तिच्या देय तारखांसह टाका, किंवा त्यांनी आधीच दिलेली आगाऊ रक्कम, म्हणजे प्रत्येक उधारी किती जुनी आहे ते बरोबर तारखेपासून मोजलं जातं.",
      },
      {
        q: "उधारी किती जुनी आहे ते कसं दिसतं?",
        a: "उधारी वयानुसार गटात दिसते: 0 ते 30, 31 ते 60, 61 ते 90, 91 ते 180, 181 ते 365 आणि 365 दिवसांपेक्षा जास्त. आलेले पैसे आधी सगळ्यात जुनी उधारी फेडतात.",
      },
      {
        q: "ग्राहकाने देण्यापेक्षा जास्त पैसे दिले तर?",
        a: "जास्तीची रक्कम आगाऊ म्हणून राहते आणि पुढच्या ट्रिपमध्ये आपोआप वापरली जाते.",
      },
    ],
  },
  cta: {
    title: "तुमच्याच ग्राहकांची उधारी CrusherDesk मध्ये पाहा",
    body: "तुमची ग्राहक यादी आणि जुनी बाकी पाठवा, आम्ही तुमच्या खऱ्या नावांनी आणि काही ट्रिप्सनी खातं दाखवतो.",
    button: "WhatsApp वर डेमो बुक करा",
    message: "नमस्कार, माझा स्टोन क्रशर आहे. मला CrusherDesk चं ग्राहक खातं पाहायचं आहे.",
  },
};

const cashbookEn: FeatureCopy = {
  htmlLang: "en-IN",
  title: "Cash book and day closing software for stone crushers | CrusherDesk",
  description:
    "Gate cash, UPI, diesel, wages and handovers in one cash book. Count the drawer, close the day, and see any difference with its reason on the owner's dashboard.",
  crumb: "Cash book",
  home: "Home",
  hero: {
    title: "A stone crusher cash book that matches the drawer",
    body: "Gate cash, UPI, diesel, wages and handovers all land in one cash book as they happen. At the end of the day you count the drawer and close the day.",
    primary: "Book a demo on WhatsApp",
    heroAlt: "Cash book with opening balance, cash in, cash out and cash in hand",
  },
  points: {
    title: "How the day closes",
    items: [
      {
        problem: "Cash in hand, always worked out",
        answer:
          "Cash paid at the gate, cash payments and cash expenses move the cash in hand. UPI and bank payments are tracked, but don't change the drawer.",
      },
      {
        problem: "Expenses by category",
        answer:
          "Diesel, wages and other spending go in with a category, and the expenses report adds them up for any period.",
      },
      {
        problem: "Handovers to the owner",
        answer:
          "Record a handover or a bank deposit and the cash in hand drops by that amount, so the closing still matches.",
      },
      {
        problem: "Count, then close",
        answer:
          "Enter what you counted. If it doesn't match, the difference is saved with a reason and shows on the owner's dashboard.",
      },
      {
        problem: "A closed day stays closed",
        answer:
          "No one can add backdated entries to a closed day. Only the owner can reopen it, with an authenticator code, and then it needs a fresh count.",
      },
      {
        problem: "Forgot to close?",
        answer:
          "The day stays open, the next day starts from the worked-out balance, and the dashboard shows the day wasn't closed.",
      },
      {
        problem: "One cash book per plant",
        answer: "Each plant has its own cash book and closing. The owner sees them together.",
      },
    ],
  },
  faq: {
    title: "Cash book questions",
    items: [
      {
        q: "What if a UPI payment comes in when there's no internet?",
        a: "Save it with a screenshot. It uploads when the network is back, and the cash in hand doesn't change.",
      },
      {
        q: "Who can close the day?",
        a: "You choose the roles. By default the owner, a partner or the accountant can close it.",
      },
      {
        q: "Is there a report for the day?",
        a: "Yes. The cash book and a one-page day closing download as a report.",
      },
      {
        q: "What if nobody closes the day by midnight?",
        a: "The day stays open. The next day starts from the worked-out balance, and the owner's dashboard shows that the day wasn't closed.",
      },
      {
        q: "Can someone add an entry to a day that's already closed?",
        a: "Not without the owner. Only the owner can reopen a closed day, with their authenticator code, and then the cash has to be counted again.",
      },
      {
        q: "How do I record cash handed to the owner or put in the bank?",
        a: "As a handover or a deposit. Cash in hand drops by that amount, so the day still closes to the drawer.",
      },
    ],
  },
  cta: {
    title: "Close a day in CrusherDesk with your own numbers",
    body: "We'll set up a demo with your expense heads and a day of your trips, and close it with you.",
    button: "Book a demo on WhatsApp",
    message: "Hi, I run a stone crusher and would like to see CrusherDesk's cash book.",
  },
};

const cashbookMr: FeatureCopy = {
  htmlLang: "mr",
  title: "स्टोन क्रशरसाठी रोख वही आणि दिवस बंदी सॉफ्टवेअर | CrusherDesk",
  description:
    "गेटवरची रोख, UPI, डिझेल, मजुरी आणि हस्तांतरण एकाच रोख वहीत. ड्रॉवर मोजा, दिवस बंद करा, आणि फरक कारणासह मालकाच्या डॅशबोर्डवर पाहा.",
  crumb: "रोख वही",
  home: "मुख्य पान",
  hero: {
    title: "स्टोन क्रशरसाठी ड्रॉवरशी जुळणारी रोख वही",
    body: "गेटवरची रोख, UPI, डिझेल, मजुरी आणि हस्तांतरण जसं घडतं तसं एकाच रोख वहीत जातं. दिवसाअखेरीस ड्रॉवर मोजा आणि दिवस बंद करा.",
    primary: "WhatsApp वर डेमो बुक करा",
    heroAlt: "सुरुवातीची शिल्लक, रोख जमा, रोख खर्च आणि हातातील रोख दाखवणारी रोख वही",
  },
  points: {
    title: "दिवस कसा बंद होतो",
    items: [
      {
        problem: "हातातील रोख नेहमी तयार",
        answer:
          "गेटवर मिळालेली रोख, रोख जमा आणि रोख खर्च हातातील रोख बदलतात. UPI आणि बँकेची रक्कम नोंदली जाते, पण ड्रॉवरची रक्कम बदलत नाही.",
      },
      {
        problem: "खर्च प्रकारानुसार",
        answer: "डिझेल, मजुरी आणि इतर खर्च प्रकारासह नोंदले जातात, आणि खर्चाचा रिपोर्ट कोणत्याही कालावधीची बेरीज देतो.",
      },
      {
        problem: "मालकाकडे रोख देणं",
        answer: "मालकाकडे दिलेली रोख किंवा बँकेत भरलेली रक्कम नोंदा, हातातील रोख तितकी कमी होते आणि बंदी जुळते.",
      },
      {
        problem: "आधी मोजा, मग बंद करा",
        answer: "मोजलेली रक्कम टाका. ती जुळली नाही तर फरक कारणासह सेव्ह होतो आणि मालकाच्या डॅशबोर्डवर दिसतो.",
      },
      {
        problem: "बंद दिवस बंदच राहतो",
        answer:
          "बंद झालेल्या दिवसात कोणीही मागच्या तारखेची नोंद करू शकत नाही. फक्त मालक ऑथेंटिकेटर कोडने तो पुन्हा उघडू शकतात, आणि मग पुन्हा मोजणी लागते.",
      },
      {
        problem: "दिवस बंद करायचा विसरलात?",
        answer:
          "दिवस उघडाच राहतो, पुढचा दिवस मोजलेल्या शिल्लकेपासून सुरू होतो, आणि डॅशबोर्डवर दिवस बंद झाला नाही असं दिसतं.",
      },
      {
        problem: "प्रत्येक प्लांटची वेगळी रोख वही",
        answer: "प्रत्येक प्लांटची स्वतःची रोख वही आणि बंदी. मालकाला सगळ्या एकत्र दिसतात.",
      },
    ],
  },
  faq: {
    title: "रोख वहीबद्दलचे प्रश्न",
    items: [
      {
        q: "इंटरनेट नसताना UPI आलं तर?",
        a: "स्क्रीनशॉटसह नोंद सेव्ह करा. नेटवर्क आल्यावर ती अपलोड होते, आणि हातातील रोख बदलत नाही.",
      },
      {
        q: "दिवस कोण बंद करू शकतं?",
        a: "भूमिका तुम्ही ठरवता. सुरुवातीला मालक, भागीदार किंवा अकाउंटंट दिवस बंद करू शकतात.",
      },
      {
        q: "दिवसाचा रिपोर्ट मिळतो का?",
        a: "हो. रोख वही आणि एका पानाची दिवस बंदी रिपोर्ट म्हणून डाउनलोड होते.",
      },
      {
        q: "रात्री बारापर्यंत दिवस बंद केला नाही तर?",
        a: "तो दिवस उघडाच राहतो. पुढचा दिवस हिशोबाने आलेल्या शिलकीपासून सुरू होतो, आणि मालकाच्या डॅशबोर्डवर दिवस बंद झाला नाही असं दिसतं.",
      },
      {
        q: "बंद केलेल्या दिवसात नंतर नोंद करता येते का?",
        a: "मालकाशिवाय नाही. बंद दिवस फक्त मालक त्यांच्या ऑथेंटिकेटर कोडने पुन्हा उघडू शकतात, आणि मग रोख पुन्हा मोजावी लागते.",
      },
      {
        q: "मालकाला दिलेली किंवा बँकेत भरलेली रोख कशी नोंदवायची?",
        a: "हँडओव्हर किंवा डिपॉझिट म्हणून. हातातली रोख तेवढ्याने कमी होते, त्यामुळे दिवस ड्रॉवरशी जुळूनच बंद होतो.",
      },
    ],
  },
  cta: {
    title: "तुमच्याच आकड्यांनी CrusherDesk मध्ये दिवस बंद करून पाहा",
    body: "तुमचे खर्चाचे प्रकार आणि एका दिवसाच्या ट्रिप्स घेऊन आम्ही डेमो तयार करतो, आणि तुमच्यासोबत दिवस बंद करतो.",
    button: "WhatsApp वर डेमो बुक करा",
    message: "नमस्कार, माझा स्टोन क्रशर आहे. मला CrusherDesk ची रोख वही पाहायची आहे.",
  },
};

const royaltyEn: FeatureCopy = {
  htmlLang: "en-IN",
  title: "Royalty pass register for stone crushers in Maharashtra | CrusherDesk",
  description:
    "Scan the DigiTP QR at the gate, catch duplicate passes, flag passes with less brass than the trip, and keep your royalty balance and register up to date.",
  crumb: "Royalty register",
  home: "Home",
  hero: {
    title: "A royalty register for stone crushers that keeps up with the gate",
    body: "Scan the DigiTP pass at the gate and CrusherDesk keeps your own register of royalty bought, passes used and the balance left.",
    primary: "Book a demo on WhatsApp",
    slipCaption: "Each plant prints from its own challan series, in Marathi or English.",
  },
  points: {
    title: "What the register tracks",
    items: [
      {
        problem: "Scan the pass at the gate",
        answer:
          "Scan the DigiTP QR with the phone camera, even without internet. A photo or screenshot of the pass is read once it uploads, and a person confirms it. You can also type it in.",
      },
      {
        problem: "Duplicate passes caught",
        answer:
          "A pass number already used on another trip is refused, and CrusherDesk shows which trip used it.",
      },
      {
        problem: "Short passes flagged",
        answer: "A pass with less brass than the trip is saved but flagged, so you can check it.",
      },
      {
        problem: "Royalty balance and a low alert",
        answer:
          "Enter the royalty you buy and CrusherDesk takes off every pass used. The dashboard warns you when the balance drops below the level you set.",
      },
      {
        problem: "Trips without a pass",
        answer: "In a plant that takes a pass per trip, the register lists every trip that has none yet.",
      },
      {
        problem: "Royalty on the bill, if you charge it",
        answer:
          "Plants that bill royalty to the customer can add it as its own line, worked out from each material's royalty rate per brass.",
      },
    ],
  },
  faq: {
    title: "Royalty questions",
    items: [
      {
        q: "Does CrusherDesk file anything with the mining department?",
        a: "No. It keeps your own record of royalty bought and passes used. Passes are still issued the usual way.",
      },
      {
        q: "We pay royalty in bulk, not per trip. Does it still work?",
        a: "Yes. In a bulk royalty plant trips have no pass field, and the register tracks only what you bought.",
      },
      {
        q: "Can my accountant get the register?",
        a: "Yes. The royalty register downloads as a report for any period.",
      },
      {
        q: "What if the same pass is scanned twice?",
        a: "The second scan is refused, and CrusherDesk shows which trip already used that pass.",
      },
      {
        q: "Will it tell me when my royalty balance is running low?",
        a: "Yes. The owner's dashboard shows an alert when the royalty you've bought, less the passes used, drops below the level set for the plant.",
      },
    ],
  },
  cta: {
    title: "See your royalty register in CrusherDesk",
    body: "We'll set up a demo with your materials and royalty rates, and scan a pass the way your operator would.",
    button: "Book a demo on WhatsApp",
    message: "Hi, I run a stone crusher and would like to see CrusherDesk's royalty register.",
  },
};

const royaltyMr: FeatureCopy = {
  htmlLang: "mr",
  title: "स्टोन क्रशरसाठी रॉयल्टी पास रजिस्टर, महाराष्ट्र | CrusherDesk",
  description:
    "गेटवर DigiTP QR स्कॅन करा, डुप्लिकेट पास पकडा, ट्रिपपेक्षा कमी ब्रासचे पास ओळखा, आणि रॉयल्टी शिल्लक व रजिस्टर अद्ययावत ठेवा.",
  crumb: "रॉयल्टी रजिस्टर",
  home: "मुख्य पान",
  hero: {
    title: "स्टोन क्रशरसाठी गेटसोबत चालणारं रॉयल्टी रजिस्टर",
    body: "गेटवर DigiTP पास स्कॅन करा, CrusherDesk घेतलेली रॉयल्टी, वापरलेले पास आणि उरलेली शिल्लक यांचं तुमचं स्वतःचं रजिस्टर ठेवतं.",
    primary: "WhatsApp वर डेमो बुक करा",
    slipCaption: "प्रत्येक प्लांटची स्वतःची चलन मालिका, मराठी किंवा इंग्रजीत.",
  },
  points: {
    title: "रजिस्टरमध्ये काय राहतं",
    items: [
      {
        problem: "गेटवर पास स्कॅन",
        answer:
          "फोनच्या कॅमेऱ्याने DigiTP QR स्कॅन करा, इंटरनेट नसतानाही. पासचा फोटो किंवा स्क्रीनशॉट अपलोड झाल्यावर वाचला जातो आणि एक व्यक्ती तो पक्का करते. टाइपही करता येतो.",
      },
      {
        problem: "डुप्लिकेट पास पकडले जातात",
        answer:
          "दुसऱ्या ट्रिपवर आधीच वापरलेला पास क्रमांक नाकारला जातो, आणि तो कोणत्या ट्रिपवर वापरला ते CrusherDesk दाखवतं.",
      },
      {
        problem: "कमी ब्रासचे पास ओळखले जातात",
        answer: "ट्रिपपेक्षा कमी ब्रासचा पास सेव्ह होतो पण वेगळा दिसतो, त्यामुळे तुम्ही तो तपासू शकता.",
      },
      {
        problem: "रॉयल्टी शिल्लक आणि कमी झाल्याची सूचना",
        answer:
          "घेतलेली रॉयल्टी नोंदा, CrusherDesk प्रत्येक वापरलेला पास वजा करतं. शिल्लक तुम्ही ठरवलेल्या पातळीखाली गेली की डॅशबोर्डवर सूचना येते.",
      },
      {
        problem: "पास नसलेल्या ट्रिप्स",
        answer: "प्रत्येक ट्रिपला पास लागणाऱ्या प्लांटमध्ये, अजून पास नसलेली प्रत्येक ट्रिप रजिस्टरमध्ये दिसते.",
      },
      {
        problem: "हवं तर बिलावर रॉयल्टी",
        answer: "ग्राहकाकडून रॉयल्टी घेणारे प्लांट ती वेगळ्या ओळीत लावू शकतात, प्रत्येक मालाच्या प्रति ब्रास रॉयल्टी दरावरून.",
      },
    ],
  },
  faq: {
    title: "रॉयल्टीबद्दलचे प्रश्न",
    items: [
      {
        q: "CrusherDesk खाण विभागाकडे काही भरतं का?",
        a: "नाही. ते घेतलेली रॉयल्टी आणि वापरलेल्या पासांचं तुमचं स्वतःचं रेकॉर्ड ठेवतं. पास नेहमीप्रमाणेच मिळतात.",
      },
      {
        q: "आम्ही रॉयल्टी एकरकमी भरतो, प्रत्येक ट्रिपला नाही. तरी चालतं का?",
        a: "हो. एकरकमी रॉयल्टीच्या प्लांटमध्ये ट्रिपवर पासची जागा नसते, आणि रजिस्टर फक्त घेतलेली रॉयल्टी दाखवतं.",
      },
      {
        q: "आमच्या CA ना रजिस्टर मिळतं का?",
        a: "हो. रॉयल्टी रजिस्टर कोणत्याही कालावधीसाठी रिपोर्ट म्हणून डाउनलोड होतं.",
      },
      {
        q: "एकच पास दोनदा स्कॅन झाला तर?",
        a: "दुसरा स्कॅन स्वीकारला जात नाही, आणि तो पास कोणत्या ट्रिपला आधीच वापरला ते CrusherDesk दाखवतो.",
      },
      {
        q: "रॉयल्टी शिल्लक कमी होत असेल तर कळेल का?",
        a: "हो. घेतलेली रॉयल्टी वजा वापरलेले पास, ही शिल्लक प्लांटसाठी ठरवलेल्या पातळीखाली गेली की मालकाच्या डॅशबोर्डवर सूचना दिसते.",
      },
    ],
  },
  cta: {
    title: "तुमचं रॉयल्टी रजिस्टर CrusherDesk मध्ये पाहा",
    body: "तुमचे माल आणि रॉयल्टी दर घेऊन आम्ही डेमो तयार करतो, आणि तुमचा ऑपरेटर करेल तसा पास स्कॅन करून दाखवतो.",
    button: "WhatsApp वर डेमो बुक करा",
    message: "नमस्कार, माझा स्टोन क्रशर आहे. मला CrusherDesk चं रॉयल्टी रजिस्टर पाहायचं आहे.",
  },
};

const challanFormatEn: FeatureCopy = {
  htmlLang: "en-IN",
  title: "Free stone crusher challan format in Excel and PDF | CrusherDesk",
  description:
    "Free stone crusher challan format in Excel or PDF, with weights, brass, rate, royalty pass and signatures. The Excel works out net weight, brass and amount.",
  crumb: "Challan format",
  home: "Home",
  hero: {
    title: "Free challan format for stone crushers",
    body: "A delivery challan to send with every truck, in Excel or as a PDF to print. Fill in the gross and tare weight, and the Excel works out the net weight, brass and amount for you.",
    primary: "Or let CrusherDesk print it",
    slipCaption: "The same challan as CrusherDesk prints it from a phone on an 80 mm printer.",
  },
  downloads: [
    {
      kind: "xlsx",
      title: "Excel challan",
      note: "Works out net weight, brass and amount as you type.",
      label: "Download Excel",
      href: "/formats/crusher-challan-format-en.xlsx",
    },
    {
      kind: "pdf",
      title: "PDF to print",
      note: "One A4 page. Print a pad of blank challans and fill them by hand.",
      label: "Download PDF",
      href: "/formats/crusher-challan-format-en.pdf",
    },
  ],
  points: {
    title: "What's on the challan",
    items: [
      {
        problem: "Your plant's details",
        answer:
          "Plant name, address, GSTIN and phone at the top, and a line to mark the plant copy or the customer copy.",
      },
      { problem: "Challan number, date and time", answer: "So every truck can be traced back to one slip." },
      { problem: "Vehicle, driver and customer", answer: "With the delivery site and the material loaded." },
      {
        problem: "Weights and brass",
        answer:
          "Gross, tare and net weight, tons per brass and the quantity in brass. The Excel works out net and brass as you type.",
      },
      {
        problem: "Rate, freight and total",
        answer:
          "Rate per brass, amount, freight and the total, with what was paid at the gate and the balance left on the customer's account.",
      },
      { problem: "Royalty pass number", answer: "A box for the pass that goes with the load." },
      {
        problem: "Signatures",
        answer: "Spaces for the driver, the person receiving the material and the plant.",
      },
    ],
  },
  faq: {
    title: "Challan format questions",
    items: [
      {
        q: "Is this challan a GST tax invoice?",
        a: "No. It's a delivery challan that goes with the truck. Bill the customer separately, for example with the free bill format.",
      },
      {
        q: "Can I change it?",
        a: "Yes. Open the Excel file and change the labels, add your logo or move things around.",
      },
      {
        q: "How is brass worked out?",
        a: "Brass is the net weight in tons divided by that material's tons per brass. One brass is 100 cubic feet.",
      },
      {
        q: "What does CrusherDesk do differently?",
        a: "It prints this challan from an Android phone in under 30 seconds, numbers it for you, and puts the trip straight into the customer's account.",
      },
    ],
  },
  cta: {
    title: "Stop writing challans by hand",
    body: "CrusherDesk prints the challan, keeps the numbers in order and updates the customer's dues in one go. We'll show you with your own trucks and rates.",
    button: "Book a demo on WhatsApp",
    message: "Hi, I downloaded the challan format and would like to see CrusherDesk print challans.",
  },
};

const challanFormatMr: FeatureCopy = {
  htmlLang: "mr",
  title: "स्टोन क्रशरसाठी मोफत चलन नमुना, Excel आणि PDF | CrusherDesk",
  description:
    "स्टोन क्रशरसाठी मोफत डिलिव्हरी चलन नमुना, Excel किंवा PDF मध्ये. वजन, ब्रास, दर, रॉयल्टी पास आणि सह्या; Excel निव्वळ वजन, ब्रास व रक्कम स्वतः काढतो.",
  crumb: "चलन नमुना",
  home: "मुख्य पान",
  hero: {
    title: "स्टोन क्रशरसाठी मोफत चलन नमुना",
    body: "प्रत्येक गाडीसोबत द्यायचं डिलिव्हरी चलन, Excel मध्ये किंवा छापण्यासाठी PDF. भरलेले आणि रिकामे वजन टाका, Excel निव्वळ वजन, ब्रास आणि रक्कम काढतो.",
    primary: "किंवा CrusherDesk ने छापा",
    slipCaption: "हेच चलन, CrusherDesk फोनवरून 80 मिमी प्रिंटरवर छापतं तसं.",
  },
  downloads: [
    {
      kind: "xlsx",
      title: "Excel चलन",
      note: "टाइप करताच निव्वळ वजन, ब्रास आणि रक्कम काढतो.",
      label: "Excel डाउनलोड करा",
      href: "/formats/crusher-challan-format-mr.xlsx",
    },
    {
      kind: "pdf",
      title: "छापण्यासाठी PDF",
      note: "एक A4 पान. कोरी चलनं छापा आणि हाताने भरा.",
      label: "PDF डाउनलोड करा",
      href: "/formats/crusher-challan-format-mr.pdf",
    },
  ],
  points: {
    title: "चलनावर काय आहे",
    items: [
      {
        problem: "तुमच्या प्लांटची माहिती",
        answer: "वर प्लांटचं नाव, पत्ता, GSTIN आणि फोन, आणि प्लांट प्रत की ग्राहक प्रत हे खुणावण्याची ओळ.",
      },
      { problem: "चलन क्रमांक, तारीख आणि वेळ", answer: "त्यामुळे प्रत्येक गाडी एका चलनापर्यंत शोधता येते." },
      { problem: "गाडी, ड्रायव्हर आणि ग्राहक", answer: "डिलिव्हरीचं ठिकाण आणि भरलेला माल यांसह." },
      {
        problem: "वजन आणि ब्रास",
        answer:
          "भरलेले, रिकामे आणि निव्वळ वजन, टन प्रति ब्रास आणि ब्रासमध्ये प्रमाण. टाइप करताच Excel निव्वळ वजन आणि ब्रास काढतो.",
      },
      {
        problem: "दर, भाडं आणि एकूण",
        answer: "प्रति ब्रास दर, रक्कम, भाडं आणि एकूण, गेटवर दिलेली रक्कम आणि ग्राहकाच्या खात्यावर उरलेली बाकी.",
      },
      { problem: "रॉयल्टी पास क्रमांक", answer: "मालासोबत जाणाऱ्या पासासाठी जागा." },
      { problem: "सह्या", answer: "ड्रायव्हर, माल घेणारा आणि प्लांट यांच्या सहीसाठी जागा." },
    ],
  },
  faq: {
    title: "चलन नमुन्याबद्दलचे प्रश्न",
    items: [
      {
        q: "हे चलन GST टॅक्स इनव्हॉइस आहे का?",
        a: "नाही. हे गाडीसोबत जाणारं डिलिव्हरी चलन आहे. ग्राहकाला वेगळं बिल द्या, उदाहरणार्थ मोफत बिल नमुन्याने.",
      },
      { q: "यात बदल करता येतो का?", a: "हो. Excel फाइल उघडा आणि शब्द बदला, तुमचा लोगो टाका किंवा मांडणी बदला." },
      {
        q: "ब्रास कसा काढला जातो?",
        a: "टनांमधलं निव्वळ वजन त्या मालाच्या टन प्रति ब्रासने भागलं की ब्रास मिळतो. एक ब्रास म्हणजे 100 घनफूट.",
      },
      {
        q: "CrusherDesk यापेक्षा काय वेगळं करतं?",
        a: "ते हे चलन Android फोनवरून 30 सेकंदांत छापतं, क्रमांक स्वतः देतं, आणि ट्रिप थेट ग्राहकाच्या खात्यात टाकतं.",
      },
    ],
  },
  cta: {
    title: "हाताने चलन लिहिणं बंद करा",
    body: "CrusherDesk एकाच वेळी चलन छापतं, क्रमांक क्रमाने ठेवतं आणि ग्राहकाची उधारी अपडेट करतं. तुमच्याच गाड्या आणि दर घेऊन आम्ही दाखवतो.",
    button: "WhatsApp वर डेमो बुक करा",
    message: "नमस्कार, मी चलन नमुना डाउनलोड केला. मला CrusherDesk ने चलन छापताना पाहायचं आहे.",
  },
};

const billFormatEn: FeatureCopy = {
  htmlLang: "en-IN",
  title: "Free stone crusher bill format: GST and non-GST, Excel and PDF | CrusherDesk",
  description:
    "Free monthly bill format for stone crushers, with a GST tax invoice and a non-GST bill. The Excel adds up the challans, freight, GST and royalty for you.",
  crumb: "Bill format",
  home: "Home",
  hero: {
    title: "Free bill format for stone crushers",
    body: "A monthly bill that lists a customer's challans, with a GST tax invoice and a non-GST bill in one file. Type the quantity and rate, and the Excel adds up the bill.",
    primary: "Or let CrusherDesk make it",
    heroAlt: "CrusherDesk billing and invoices list with two issued bills",
  },
  downloads: [
    {
      kind: "xlsx",
      title: "Excel bill",
      note: "Two sheets, GST and non-GST. Adds up the challans, tax, freight and royalty.",
      label: "Download Excel",
      href: "/formats/crusher-bill-format-en.xlsx",
    },
    {
      kind: "pdf",
      title: "PDF to print",
      note: "Two A4 pages, one GST tax invoice and one non-GST bill, to fill by hand.",
      label: "Download PDF",
      href: "/formats/crusher-bill-format-en.pdf",
    },
  ],
  points: {
    title: "What's on the bill",
    items: [
      {
        problem: "GST and non-GST in one file",
        answer: "One sheet is a GST tax invoice and the other a non-GST bill, so the two never get mixed.",
      },
      {
        problem: "One line per challan",
        answer:
          "Challan number, date, vehicle, material, quantity, unit and rate. The amount works out as you type.",
      },
      {
        problem: "Tax worked out",
        answer:
          "Type the CGST and SGST rate, or IGST for a customer in another state, and the tax and total fill in. GST is worked out on the goods plus billed freight.",
      },
      {
        problem: "Freight and royalty",
        answer:
          "Separate lines for freight and royalty. Billed freight is added before GST, because it is part of the taxable value; royalty is added after tax.",
      },
      {
        problem: "The details a tax invoice asks for",
        answer:
          "Spaces for invoice number and date, your and the customer's GSTIN, HSN, state and code, place of supply, reverse charge and signature, the items CGST Rule 46 lists.",
      },
    ],
  },
  faq: {
    title: "Bill format questions",
    items: [
      {
        q: "Can I use this as my GST invoice?",
        a: "It has spaces for what a tax invoice needs, but check it with your CA before you use it, since your business may need more.",
      },
      {
        q: "Can I bill a whole month on one bill?",
        a: "Yes. It has 15 lines, one per challan. Add more rows in Excel if you need them.",
      },
      {
        q: "What does CrusherDesk do differently?",
        a: "It makes this bill from the challans you already printed, keeps GST and non-GST numbering separate and makes sure no trip is billed twice.",
      },
    ],
  },
  cta: {
    title: "Make the month's bills from your challans",
    body: "CrusherDesk turns a customer's trips into one bill in a few taps, and the total always matches the trips. We'll show you with your own customers.",
    button: "Book a demo on WhatsApp",
    message: "Hi, I downloaded the bill format and would like to see CrusherDesk's billing.",
  },
};

const billFormatMr: FeatureCopy = {
  htmlLang: "mr",
  title: "स्टोन क्रशरसाठी मोफत बिल नमुना: GST आणि बिगर-GST, Excel आणि PDF | CrusherDesk",
  description:
    "स्टोन क्रशरसाठी मोफत मासिक बिल नमुना डाउनलोड करा, GST टॅक्स इनव्हॉइस आणि बिगर-GST बिलासह. Excel चलनं, भाडं, GST आणि रॉयल्टी स्वतः जोडतो.",
  crumb: "बिल नमुना",
  home: "मुख्य पान",
  hero: {
    title: "स्टोन क्रशरसाठी मोफत बिल नमुना",
    body: "ग्राहकाची चलनं दाखवणारं मासिक बिल, एकाच फाइलमध्ये GST टॅक्स इनव्हॉइस आणि बिगर-GST बिल. प्रमाण आणि दर टाका, Excel बिलाची बेरीज करतो.",
    primary: "किंवा CrusherDesk ने करा",
    heroAlt: "CrusherDesk मधील बिलं आणि इनव्हॉइसची यादी, दोन बिलांसह",
  },
  downloads: [
    {
      kind: "xlsx",
      title: "Excel बिल",
      note: "GST आणि बिगर-GST अशा दोन शीट. चलनं, कर, भाडं आणि रॉयल्टीची बेरीज स्वतः करतो.",
      label: "Excel डाउनलोड करा",
      href: "/formats/crusher-bill-format-mr.xlsx",
    },
    {
      kind: "pdf",
      title: "छापण्यासाठी PDF",
      note: "दोन A4 पानं, एक GST टॅक्स इनव्हॉइस आणि एक बिगर-GST बिल, हाताने भरण्यासाठी.",
      label: "PDF डाउनलोड करा",
      href: "/formats/crusher-bill-format-mr.pdf",
    },
  ],
  points: {
    title: "बिलावर काय आहे",
    items: [
      {
        problem: "GST आणि बिगर-GST एकाच फाइलमध्ये",
        answer: "एका शीटवर GST टॅक्स इनव्हॉइस आणि दुसऱ्यावर बिगर-GST बिल, त्यामुळे दोन्ही कधी मिसळत नाहीत.",
      },
      {
        problem: "प्रत्येक चलनाची एक ओळ",
        answer: "चलन क्रमांक, तारीख, गाडी, माल, प्रमाण, एकक आणि दर. टाइप करताच रक्कम येते.",
      },
      {
        problem: "कर आपोआप",
        answer:
          "CGST आणि SGST दर टाका, किंवा दुसऱ्या राज्यातील ग्राहकासाठी IGST, आणि कर व एकूण रक्कम भरते. GST मालाची किंमत आणि बिलातील भाडं मिळून काढला जातो.",
      },
      {
        problem: "भाडं आणि रॉयल्टी",
        answer:
          "भाडं आणि रॉयल्टीसाठी वेगळ्या ओळी. बिलातील भाडं करपात्र रकमेचा भाग असल्याने GST आधी जोडलं जातं; रॉयल्टी करानंतर जोडली जाते.",
      },
      {
        problem: "टॅक्स इनव्हॉइसला लागणारी माहिती",
        answer:
          "बिल क्रमांक व तारीख, तुमचा आणि ग्राहकाचा GSTIN, HSN, राज्य व कोड, पुरवठ्याचं ठिकाण, रिव्हर्स चार्ज आणि सही यांसाठी जागा, CGST नियम 46 मध्ये दिलेल्या बाबी.",
      },
    ],
  },
  faq: {
    title: "बिल नमुन्याबद्दलचे प्रश्न",
    items: [
      {
        q: "हे GST इनव्हॉइस म्हणून वापरता येईल का?",
        a: "टॅक्स इनव्हॉइसला लागणाऱ्या माहितीसाठी जागा आहे, पण वापरण्याआधी तुमच्या CA कडून तपासून घ्या, कारण तुमच्या व्यवसायाला आणखी काही लागू शकतं.",
      },
      {
        q: "पूर्ण महिन्याचं एक बिल करता येईल का?",
        a: "हो. यात प्रत्येक चलनासाठी एक, अशा 15 ओळी आहेत. लागल्यास Excel मध्ये ओळी वाढवा.",
      },
      {
        q: "CrusherDesk यापेक्षा काय वेगळं करतं?",
        a: "ते आधी छापलेल्या चलनांपासून हे बिल करतं, GST आणि बिगर-GST क्रमांक वेगळे ठेवतं आणि एकही ट्रिप दोनदा बिलात जाऊ देत नाही.",
      },
    ],
  },
  cta: {
    title: "चलनांपासून महिन्याची बिलं करा",
    body: "CrusherDesk ग्राहकाच्या ट्रिप्सचं एक बिल काही टॅपमध्ये करतं, आणि बेरीज नेहमी ट्रिप्सशी जुळते. तुमच्याच ग्राहकांसह आम्ही दाखवतो.",
    button: "WhatsApp वर डेमो बुक करा",
    message: "नमस्कार, मी बिल नमुना डाउनलोड केला. मला CrusherDesk चं बिलिंग पाहायचं आहे.",
  },
};

export const features = {
  challan: { en: challanEn, mr: challanMr },
  billing: { en: billingEn, mr: billingMr },
  trip: { en: tripEn, mr: tripMr },
  ledger: { en: ledgerEn, mr: ledgerMr },
  cashbook: { en: cashbookEn, mr: cashbookMr },
  royalty: { en: royaltyEn, mr: royaltyMr },
  challanFormat: { en: challanFormatEn, mr: challanFormatMr },
  billFormat: { en: billFormatEn, mr: billFormatMr },
} satisfies Record<string, Record<Lang, FeatureCopy>>;

export type FeatureKey = keyof typeof features;
