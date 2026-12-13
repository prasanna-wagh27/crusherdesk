// Every claim here matches what the product does today (docs/spec/*). No prices, no testimonials.
export type Lang = "en" | "mr";

export const CONTACT = "hello@crusherdesk.com";
export const APP_URL = "https://app.crusherdesk.com";
export const WHATSAPP = "918010950380";
export const OUTGRID_URL = "https://outgridlabs.com";
/** The clickable product demo (apps/demo), served under /demo/ on its own domain with sample data. */
export const DEMO_URL = "https://crusherdesk.outgridlabs.com/demo/";

const en = {
  htmlLang: "en-IN",
  title: "Stone crusher software for trips, challans and accounts | CrusherDesk",
  description:
    "Stone crusher software for Maharashtra: record trips at the weighbridge, print Marathi challans and keep customer dues, cash and GST bills up to date, even without internet.",
  nav: {
    how: "How a trip works",
    owner: "For owners",
    faq: "Questions",
    login: "Log in",
    demo: "Book a demo",
    tryDemo: "Try the live demo",
    menu: "Menu",
    whatsapp: "Chat on WhatsApp",
  },
  switchTo: { label: "मराठी", href: "/mr/" },
  hero: {
    kicker: "Stone crusher software for Maharashtra",
    title: ["Every truck on record.", "Every rupee accounted for."],
    body: "Your operator records the trip and prints the challan in under 30 seconds. You see trips, cash and customer dues on your phone, wherever you are. No network at the plant? It keeps working.",
    primary: "Book a demo on WhatsApp",
    secondary: "See how a trip works",
    points: [
      "We set everything up for you",
      "Works without internet",
      "Any Android phone and Bluetooth printer",
    ],
    slipCaption: "A real challan, laid out by CrusherDesk's print engine for an 80 mm printer.",
  },
  facts: [
    {
      title: "Works without internet",
      body: "Trips save and print with no signal. They go up on their own when the network is back.",
    },
    {
      title: "Marathi on any printer",
      body: "Slips print as an image, so Devanagari comes out right even on a cheap 58 mm printer.",
    },
    {
      title: "Four taps to a trip",
      body: "Vehicle, customer, material, weight. Everything else fills in from that vehicle's last trip.",
    },
    {
      title: "Rates stay off the cabin phone",
      body: "Turn on Hide Money for an operator and rates and amounts disappear from their screen and slips.",
    },
  ],
  trip: {
    title: "A trip at the gate takes under 30 seconds",
    body: "The cabin app does one job: get the truck weighed, billed and out of the gate. Big buttons, Marathi by default, and nothing the operator doesn't need.",
    steps: [
      {
        title: "Pick the truck",
        body: "The last eight vehicles are one tap away. Tare weight is already filled in.",
      },
      {
        title: "Customer and material are ready",
        body: "Both come from that vehicle's last trip. Change only what's different today.",
      },
      {
        title: "Enter the weight",
        body: "Type the gross weight and net and brass are worked out as you type. Or photograph the weighbridge slip and let CrusherDesk read it.",
      },
      {
        title: "Print the challan",
        body: "A challan with a QR code comes out of the Bluetooth printer, in Marathi or English. If the printer is off, the trip is saved anyway and marked not printed.",
      },
    ],
    phoneAlt: "CrusherDesk new trip screen in Marathi on a phone, with vehicle numbers as buttons",
    more: "More about challan printing",
    billingMore: "More about billing",
    ledgerMore: "More about customer dues",
    cashbookMore: "More about the cash book",
    tripMore: "More about trip entry",
    scene:
      "Truck on the scale, weight read, challan printed, gate open. The trip is already on the owner's phone.",
  },
  owner: {
    title: "Know where you stand without calling the plant",
    body: "Open the dashboard on your phone or laptop: trips, brass, sales, cash and dues for today or any day, for one plant or all of them.",
    alt: "CrusherDesk dashboard showing today's trips, brass sold, sales, customer dues, cash and UPI, expenses and top overdue customers",
    notes: [
      { title: "Today in one line", body: "Trips, brass and sales, before tax and after." },
      { title: "Dues at a glance", body: "What customers owe, and who is the longest overdue." },
      { title: "Cash or UPI", body: "How today's money came in, and what is in the drawer." },
      {
        title: "Needs attention",
        body: "Edits after printing, credit overrides and cash differences, with the operator's name.",
      },
    ],
  },
  features: [
    {
      key: "ledger",
      title: "Customer accounts that keep themselves",
      body: "Every trip and payment lands in the customer's ledger the moment it's saved. Set a credit limit and credit days per customer, and CrusherDesk warns the operator or stops the trip when they go over. Share a PDF statement in two taps.",
      alt: "Customer ledger for Deshmukh Constructions with trips, payments and running balance",
    },
    {
      key: "billing",
      title: "Monthly bills from trips you already have",
      body: "Pick the customer and the period, and their trips become one invoice. GST and non-GST bills stay separate with their own numbering, and the bill always adds up to the trips on it.",
      alt: "Billing and invoices list with two issued bills",
    },
    {
      key: "cashbook",
      title: "Close the day with the cash you counted",
      body: "Gate cash, UPI, diesel, wages and handovers all land in one cash book. Count the drawer and close the day. A difference needs a reason, and only the owner can reopen a closed day.",
      alt: "Cash book with opening balance, cash in, cash out and cash in hand",
    },
    {
      key: "reports",
      title: "Reports your CA can open",
      body: "Daily sales, dues ageing, material sales, vehicle freight, royalty register and expenses. One click downloads an Excel workbook for your accountant.",
      alt: "Daily sales register report with download buttons for Excel, CSV and PDF",
    },
  ],
  marathi: {
    title: "Marathi in the cabin, English in the office if you want",
    body: "Each person picks their own language: Marathi, Hindi or English. Operators get Marathi unless they choose otherwise, and challans print in the plant's language.",
    alt: "Trips list with challan numbers, vehicles, customers and totals",
    phoneAlt: "CrusherDesk dashboard on a phone",
  },
  more: {
    title: "Also in CrusherDesk",
    items: [
      {
        title: "Royalty passes",
        body: "Scan the DigiTP QR. Duplicate passes are caught, and a pass with less brass than the trip is flagged.",
      },
      {
        title: "Vehicle papers",
        body: "PUC, insurance, tax and fitness dates, with a warning before they run out.",
      },
      {
        title: "More than one plant",
        body: "Each plant has its own challan series and cash book. You see them together.",
      },
      {
        title: "People and roles",
        body: "Owner, partner, accountant and operator, each seeing only what their job needs.",
      },
      {
        title: "Nothing disappears quietly",
        body: "Deleted trips go to a recycle bin. Edits after printing are flagged and kept in the history.",
      },
      {
        title: "Your records stay yours",
        body: "Every record is locked to your company. The owner signs in with an authenticator code.",
      },
    ],
  },
  faq: {
    title: "Questions owners ask",
    items: [
      {
        q: "What happens when the internet goes down?",
        a: "Nothing changes in the cabin. Trips are saved on the phone, challan numbers come from a block reserved for that phone, and slips print as usual. Everything goes up to the server when the network is back.",
      },
      {
        q: "Which printer do I need?",
        a: "Any 80 mm or 58 mm Bluetooth thermal printer that speaks ESC/POS, which is most of them. The phone remembers it and reconnects on its own.",
      },
      {
        q: "Do I need a computer?",
        a: "No. The cabin runs on an Android phone. The owner can use the same app or any browser. A computer helps for monthly billing, but it isn't required.",
      },
      {
        q: "Can we bring our existing customers and vehicles?",
        a: "Yes. Send us your list in Excel and we import customers, vehicles, materials and rates before you start.",
      },
      {
        q: "Does it work on iPhone?",
        a: "The owner can use CrusherDesk in Safari. The cabin app is Android only for now.",
      },
      {
        q: "How do we get started?",
        a: "We set up your company, import your masters, pair your printer and train your operators. You go live when the first real trip prints correctly.",
      },
    ],
  },
  cta: {
    title: "See it with your own trucks and rates",
    body: "We'll set up a demo with your materials, rates and a few of your customers, and show you a day at your gate.",
    button: "Book a demo on WhatsApp",
    subject: "CrusherDesk demo",
    message: "Hi, I run a stone crusher and would like a CrusherDesk demo.",
    or: "Or email us at",
    local: { lead: "We set everything up for crushers across Maharashtra:" },
  },
  footer: {
    madeBy: "Designed and developed by",
    login: "Log in to CrusherDesk",
    demo: "Try the live demo",
    brass: "Brass calculator",
    challan: "Challan software",
    billing: "Billing software",
    trip: "Trip entry",
    ledger: "Customer ledger",
    cashbook: "Cash book",
    royalty: "Royalty register",
    challanFormat: "Free challan format",
    billFormat: "Free bill format",
    software: "Software",
    tools: "Free tools",
    areas: "Areas we serve",
  },
};

export type Copy = typeof en;

const mr: Copy = {
  htmlLang: "mr",
  title: "स्टोन क्रशर सॉफ्टवेअर: ट्रिप, चलन आणि हिशोब | CrusherDesk",
  description:
    "वजनकाट्यावर प्रत्येक ट्रिपची नोंद, ब्लूटूथ प्रिंटरवर मराठी चलन, आणि उधारी, रोख व बिलं रोजच्या रोज. इंटरनेट नसतानाही. महाराष्ट्रातील स्टोन क्रशरसाठी बनवलेलं.",
  nav: {
    how: "ट्रिप कशी होते",
    owner: "मालकांसाठी",
    faq: "प्रश्न",
    login: "लॉग इन",
    demo: "डेमो बुक करा",
    tryDemo: "लाइव्ह डेमो वापरून पाहा",
    menu: "मेनू",
    whatsapp: "WhatsApp वर बोला",
  },
  switchTo: { label: "English", href: "/" },
  hero: {
    kicker: "महाराष्ट्रातील स्टोन क्रशरसाठी सॉफ्टवेअर",
    title: ["प्रत्येक ट्रकची नोंद.", "प्रत्येक रुपयाचा हिशोब."],
    body: "ऑपरेटर ३० सेकंदांत ट्रिपची नोंद करतो आणि चलन छापतो. ट्रिप्स, रोख आणि उधारी तुम्हाला कुठूनही फोनवर दिसते. प्लांटवर नेटवर्क नसलं तरी काम थांबत नाही.",
    primary: "WhatsApp वर डेमो बुक करा",
    secondary: "ट्रिप कशी होते ते पाहा",
    points: ["सगळा सेटअप आम्ही करून देतो", "इंटरनेटशिवाय चालतं", "कोणताही Android फोन आणि ब्लूटूथ प्रिंटर"],
    slipCaption: "खरं चलन: CrusherDesk च्या प्रिंट इंजिनने 80 मिमी प्रिंटरसाठी तयार केलेलं.",
  },
  facts: [
    {
      title: "इंटरनेटशिवाय चालतं",
      body: "नेटवर्क नसतानाही ट्रिप सेव्ह होते आणि चलन छापलं जातं. नेटवर्क आल्यावर सगळं आपोआप सर्व्हरवर जातं.",
    },
    {
      title: "कोणत्याही प्रिंटरवर मराठी",
      body: "चलन चित्ररूपात छापलं जातं, त्यामुळे स्वस्त 58 मिमी प्रिंटरवरही मराठी अक्षरं बरोबर येतात.",
    },
    {
      title: "चार टॅपमध्ये ट्रिप",
      body: "गाडी, ग्राहक, माल, वजन. बाकी सगळं त्या गाडीच्या मागच्या ट्रिपमधून भरलं जातं.",
    },
    {
      title: "केबिनच्या फोनवर दर दिसत नाहीत",
      body: "ऑपरेटरसाठी Hide Money चालू केलं की दर आणि रक्कम त्याच्या स्क्रीनवरून आणि चलनावरून गायब.",
    },
  ],
  trip: {
    title: "गेटवरची एक ट्रिप ३० सेकंदांच्या आत",
    body: "केबिन ॲप एकाच कामासाठी बनवलंय: ट्रकचं वजन, चलन आणि ट्रक बाहेर. मोठी बटणं, मराठी आधीपासून, आणि ऑपरेटरला नको असलेलं काहीही नाही.",
    steps: [
      {
        title: "गाडी निवडा",
        body: "शेवटच्या आठ गाड्या एका टॅपवर. रिकाम्या गाडीचं वजन आधीच भरलेलं.",
      },
      {
        title: "ग्राहक आणि माल तयार",
        body: "दोन्ही त्या गाडीच्या मागच्या ट्रिपमधून येतात. आज जे वेगळं आहे तेवढंच बदला.",
      },
      {
        title: "वजन टाका",
        body: "एकूण वजन टाइप करताच निव्वळ वजन आणि ब्रास तयार. किंवा धर्मकाट्याच्या पावतीचा फोटो काढा, CrusherDesk तो वाचतं.",
      },
      {
        title: "चलन छापा",
        body: "QR कोडसह मराठी चलन ब्लूटूथ प्रिंटरमधून बाहेर. प्रिंटर बंद असला तरी ट्रिप सेव्ह होते आणि 'छापलं नाही' अशी खूण राहते.",
      },
    ],
    phoneAlt: "फोनवर मराठीतील नवीन ट्रिप स्क्रीन, गाडी नंबर बटणांच्या रूपात",
    more: "चलन छपाईबद्दल अधिक",
    billingMore: "बिलिंगबद्दल अधिक",
    ledgerMore: "ग्राहक उधारीबद्दल अधिक",
    cashbookMore: "रोख वहीबद्दल अधिक",
    tripMore: "ट्रिप नोंदीबद्दल अधिक",
    scene: "गाडी काट्यावर, वजन नोंदलं, चलन छापलं, गेट उघडलं. ट्रिप मालकाच्या फोनवर आधीच पोचली आहे.",
  },
  owner: {
    title: "प्लांटवर फोन न करता सगळं समजतं",
    body: "फोन किंवा लॅपटॉपवर डॅशबोर्ड उघडा: आजच्या किंवा कोणत्याही दिवसाच्या ट्रिप्स, ब्रास, विक्री, रोख आणि उधारी, एका प्लांटची किंवा सगळ्या प्लांटची.",
    alt: "आजच्या ट्रिप्स, ब्रास, विक्री, उधारी, रोख व UPI, खर्च आणि थकबाकीदार ग्राहक दाखवणारा CrusherDesk डॅशबोर्ड",
    notes: [
      { title: "आजचा दिवस एका ओळीत", body: "ट्रिप्स, ब्रास आणि विक्री, करापूर्वी आणि करासह." },
      { title: "उधारी एका नजरेत", body: "ग्राहकांकडून किती येणं आहे, आणि सगळ्यात जुनी थकबाकी कोणाची." },
      { title: "रोख की UPI", body: "आजचे पैसे कसे आले, आणि गल्ल्यात किती आहेत." },
      {
        title: "लक्ष द्या",
        body: "छापल्यानंतर केलेले बदल, क्रेडिट मर्यादा ओलांडणं आणि रोखीतील फरक, ऑपरेटरच्या नावासह.",
      },
    ],
  },
  features: [
    {
      key: "ledger",
      title: "उधारी आपोआप लिहिली जाते",
      body: "प्रत्येक ट्रिप आणि जमा पैसे सेव्ह होताच ग्राहकाच्या खात्यात जातात. प्रत्येक ग्राहकासाठी क्रेडिट मर्यादा आणि दिवस ठरवा; मर्यादा ओलांडली की CrusherDesk ऑपरेटरला सावध करतं किंवा ट्रिप थांबवतं. दोन टॅपमध्ये PDF स्टेटमेंट पाठवा.",
      alt: "देशमुख कन्स्ट्रक्शन्सचं खातं: ट्रिप्स, जमा पैसे आणि चालू शिल्लक",
    },
    {
      key: "billing",
      title: "असलेल्या ट्रिप्समधून महिन्याचं बिल",
      body: "ग्राहक आणि कालावधी निवडा, त्याच्या ट्रिप्सचं एक बिल तयार. GST आणि बिगर-GST बिलं वेगळ्या क्रमांकांसह वेगळी राहतात, आणि बिलाची बेरीज नेहमी ट्रिप्सशी जुळते.",
      alt: "बिलिंग आणि इनव्हॉइस यादी, दोन बिलं जारी",
    },
    {
      key: "cashbook",
      title: "मोजलेल्या रोखीने दिवस बंद करा",
      body: "गेटवरची रोख, UPI, डिझेल, पगार आणि रोख सुपूर्द, सगळं एकाच रोख वहीत. गल्ला मोजा आणि दिवस बंद करा. फरक असेल तर कारण लिहावं लागतं, आणि बंद दिवस फक्त मालकच परत उघडू शकतो.",
      alt: "सुरुवातीची शिल्लक, रोख जमा, रोख खर्च आणि हातातील रोख दाखवणारी रोख वही",
    },
    {
      key: "reports",
      title: "तुमच्या CA ला चालणारे रिपोर्ट्स",
      body: "रोजची विक्री, थकबाकीचं वय, मालानुसार विक्री, गाडीभाडं, रॉयल्टी रजिस्टर आणि खर्च. एका क्लिकवर CA साठी Excel वर्कबुक.",
      alt: "Excel, CSV आणि PDF डाउनलोड बटणांसह रोजच्या विक्रीचं रजिस्टर",
    },
  ],
  marathi: {
    title: "केबिनमध्ये मराठी, हवं तर ऑफिसमध्ये English",
    body: "प्रत्येक जण स्वतःची भाषा निवडतो: मराठी, हिंदी किंवा English. ऑपरेटरसाठी आधीपासून मराठी, आणि चलन प्लांटच्या भाषेत छापलं जातं.",
    alt: "तोच डॅशबोर्ड मराठीत",
    phoneAlt: "फोनवर मराठी डॅशबोर्ड",
  },
  more: {
    title: "CrusherDesk मध्ये हेही आहे",
    items: [
      {
        title: "रॉयल्टी पास",
        body: "DigiTP चा QR स्कॅन करा. एकच पास दोनदा वापरला तर लगेच समजतं, आणि ट्रिपपेक्षा कमी ब्रासचा पास खूण केला जातो.",
      },
      {
        title: "गाडीची कागदपत्रं",
        body: "PUC, विमा, टॅक्स आणि फिटनेसच्या तारखा, संपण्याआधी सूचना.",
      },
      {
        title: "एकापेक्षा जास्त प्लांट",
        body: "प्रत्येक प्लांटची स्वतंत्र चलन मालिका आणि रोख वही. तुम्हाला सगळं एकत्र दिसतं.",
      },
      {
        title: "माणसं आणि भूमिका",
        body: "मालक, भागीदार, अकाउंटंट आणि ऑपरेटर, प्रत्येकाला त्याच्या कामापुरतंच दिसतं.",
      },
      {
        title: "काहीही गुपचूप गायब होत नाही",
        body: "डिलीट केलेल्या ट्रिप्स रिसायकल बिनमध्ये जातात. छापल्यानंतरचे बदल खूण करून इतिहासात राहतात.",
      },
      {
        title: "तुमचा डेटा तुमचाच",
        body: "प्रत्येक नोंद फक्त तुमच्या कंपनीपुरती बंद. मालक ऑथेंटिकेटर कोडने लॉग इन करतो.",
      },
    ],
  },
  faq: {
    title: "मालक विचारतात ते प्रश्न",
    items: [
      {
        q: "इंटरनेट गेलं तर काय होतं?",
        a: "केबिनमध्ये काहीच बदलत नाही. ट्रिप्स फोनवर सेव्ह होतात, चलन नंबर त्या फोनसाठी राखून ठेवलेल्या मालिकेतून येतात, आणि चलन नेहमीसारखं छापलं जातं. नेटवर्क आल्यावर सगळं सर्व्हरवर जातं.",
      },
      {
        q: "कोणता प्रिंटर लागतो?",
        a: "ESC/POS चालणारा कोणताही 80 मिमी किंवा 58 मिमी ब्लूटूथ थर्मल प्रिंटर; बहुतेक प्रिंटर असेच असतात. फोन तो लक्षात ठेवतो आणि आपोआप जोडतो.",
      },
      {
        q: "कॉम्प्युटर लागतो का?",
        a: "नाही. केबिनचं काम Android फोनवर होतं. मालक तेच ॲप किंवा कोणताही ब्राउझर वापरू शकतो. महिन्याच्या बिलांसाठी कॉम्प्युटर सोयीचा, पण गरजेचा नाही.",
      },
      {
        q: "आमचे जुने ग्राहक आणि गाड्या आणता येतील का?",
        a: "हो. तुमची यादी Excel मध्ये पाठवा; सुरू करण्याआधी आम्ही ग्राहक, गाड्या, माल आणि दर भरून देतो.",
      },
      {
        q: "iPhone वर चालतं का?",
        a: "मालक Safari मध्ये CrusherDesk वापरू शकतो. केबिन ॲप सध्या फक्त Android साठी आहे.",
      },
      {
        q: "सुरुवात कशी करायची?",
        a: "आम्ही तुमची कंपनी तयार करतो, मास्टर्स भरतो, प्रिंटर जोडतो आणि ऑपरेटरना शिकवतो. पहिली खरी ट्रिप बरोबर छापली गेली की तुम्ही सुरू.",
      },
    ],
  },
  cta: {
    title: "तुमच्याच गाड्या आणि दरांसह पाहा",
    body: "तुमचा माल, दर आणि काही ग्राहक घेऊन आम्ही डेमो तयार करतो, आणि तुमच्या गेटवरचा एक दिवस दाखवतो.",
    button: "WhatsApp वर डेमो बुक करा",
    subject: "CrusherDesk डेमो",
    message: "नमस्कार, माझा स्टोन क्रशर आहे. मला CrusherDesk चा डेमो पाहायचा आहे.",
    or: "किंवा ईमेल करा:",
    local: { lead: "महाराष्ट्रभरातील क्रशरसाठी सगळा सेटअप आम्ही करून देतो:" },
  },
  footer: {
    madeBy: "डिझाइन आणि डेव्हलपमेंट:",
    login: "CrusherDesk मध्ये लॉग इन",
    demo: "लाइव्ह डेमो वापरून पाहा",
    brass: "ब्रास कॅल्क्युलेटर",
    challan: "चलन सॉफ्टवेअर",
    billing: "बिलिंग सॉफ्टवेअर",
    trip: "ट्रिप नोंद",
    ledger: "ग्राहक खाते",
    cashbook: "रोख वही",
    royalty: "रॉयल्टी रजिस्टर",
    challanFormat: "मोफत चलन नमुना",
    billFormat: "मोफत बिल नमुना",
    software: "सॉफ्टवेअर",
    tools: "मोफत साधनं",
    areas: "आमची सेवा जिथे आहे",
  },
};

export const copy: Record<Lang, Copy> = { en, mr };
