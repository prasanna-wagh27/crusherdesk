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
}

const challanEn: FeatureCopy = {
  htmlLang: "en-IN",
  title: "Stone crusher challan software with Marathi printing | CrusherDesk",
  description:
    "Print stone crusher delivery challans in Marathi or English from an Android phone on any Bluetooth thermal printer, even without internet. A trip takes under 30 seconds.",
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
    "Turn a customer's challans into one monthly bill. GST and non-GST bills keep their own numbering, a trip can't be billed twice, and the bill always adds up to its trips.",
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
    ],
  },
  cta: {
    title: "तुमच्याच ट्रिप्सपासून महिन्याचं बिल करून पाहा",
    body: "तुमचा माल, दर आणि काही ग्राहक घेऊन आम्ही डेमो तयार करतो, आणि महिनाअखेरीस जसं बिल कराल तसं करून दाखवतो.",
    button: "WhatsApp वर डेमो बुक करा",
    message: "नमस्कार, माझा स्टोन क्रशर आहे. मला CrusherDesk चं बिलिंग पाहायचं आहे.",
  },
};

export const features = {
  challan: { en: challanEn, mr: challanMr },
  billing: { en: billingEn, mr: billingMr },
} satisfies Record<string, Record<Lang, FeatureCopy>>;

export type FeatureKey = keyof typeof features;
