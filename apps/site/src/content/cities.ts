// City pages beyond Pune. Same rule as copy.ts: every product claim matches what CrusherDesk does
// today, no prices, no testimonials, no plants named as if they were customers. Setup is described
// as done for the owner, without saying where it happens.
import type { Lang } from "./copy.ts";
import { type PuneCopy, pune } from "./pune.ts";

interface Extra {
  demandTitle: string;
  demand: string[];
  local: { problem: string; answer: string };
  faq: { q: string; a: string };
}

export type CityCopy = PuneCopy & {
  demand?: {
    title: string;
    items: string[];
    sourcesLabel: string;
    sources: { label: string; href: string }[];
  };
};

interface CityInput {
  sources: { label: string; href: string }[];
  dropRoyalty?: boolean; // the city's own point already covers royalty
  extra: { en: Extra; mr: Extra };
  en: {
    name: string; // as it goes in titles, e.g. "Ahilyanagar (Ahmednagar)"
    short: string; // in running text, e.g. "Ahilyanagar"
    district: string; // "Ahilyanagar district"
    span: string; // "From Sangamner to Shrigonda and Akole to Jamkhed"
    descPlaces: string; // "Ahilyanagar, Sangamner, Shrirampur and Shrigonda"
    twoPlants: [string, string];
    places: string[];
  };
  mr: {
    name: string;
    short: string;
    district: string;
    span: string;
    descPlaces: string;
    twoPlants: [string, string];
    places: string[];
  };
}

function enCopy(c: CityInput["en"], x: Extra, src: CityInput): CityCopy {
  const copy: CityCopy = {
    htmlLang: "en-IN",
    title: `Stone crusher software in ${c.name} | CrusherDesk`,
    description: `Trip entry, Marathi challans, customer credit and a cash book for stone crushers in ${c.descPlaces}. Works without internet. We set everything up for you.`,
    crumb: c.short,
    home: "Home",
    hero: {
      title: `Stone crusher software for ${c.name}`,
      body: `${c.span}: record each trip in under 30 seconds, print the challan in Marathi, and keep every customer's dues in one place. We set everything up for you.`,
      primary: "Book a demo on WhatsApp",
      secondary: "How we get you started",
      phoneAlt: "CrusherDesk new trip screen on a phone, with vehicle numbers as buttons",
    },
    local: {
      title: `Built for how crushers around ${c.short} work`,
      items: [
        x.local,
        {
          problem: "Tippers queue up at the gate",
          answer:
            "The last eight vehicles are one tap away and the tare is already filled in. A trip takes under 30 seconds, so the line keeps moving.",
        },
        {
          problem: "Builders, road contractors and ready-mix plants buy on credit",
          answer:
            "Set a credit limit and credit days for each customer. CrusherDesk warns the operator or stops the trip when they go over, and turns a month of trips into one bill, GST or non-GST.",
        },
        {
          problem: "Quarries away from town have weak signal",
          answer:
            "Trips save and challans print with no network. Everything goes up to the server when the signal comes back.",
        },
        {
          problem: "You aren't at the plant all day",
          answer:
            "See today's trips, brass, cash and dues on your phone. Edits after printing and cash differences show up with the operator's name.",
        },
        {
          problem: "Every load needs a royalty pass that matches it",
          answer:
            "Scan the pass QR. Duplicate passes are caught, and a pass with less brass than the trip is flagged.",
        },
      ],
    },
    owner: {
      title: "Check on the plant without driving there",
      body: "Open the dashboard on your phone or laptop: trips, brass, sales, cash and dues for today or any day, for one plant or all of them.",
      alt: "CrusherDesk dashboard showing today's trips, brass sold, sales, customer dues, cash and UPI",
    },
    areas: {
      title: `Anywhere in ${c.district}`,
      body: `Wherever your plant is in ${c.district}, we set up CrusherDesk for you and train your operators.`,
      places: c.places,
    },
    start: {
      title: "How we get you started",
      steps: [
        {
          title: "Demo on WhatsApp",
          body: "Send us a message. We show you CrusherDesk with your own materials and rates.",
        },
        {
          title: "Send your lists",
          body: "Customers, vehicles, materials and rates in Excel. We import them before day one.",
        },
        {
          title: "We set it up for you",
          body: "We pair your Bluetooth printer, set up the cabin phone and train your operators in Marathi.",
        },
        { title: "First real trip", body: "You go live when the first real trip prints correctly." },
      ],
    },
    faq: {
      title: `Questions from crusher owners around ${c.short}`,
      items: [
        {
          q: "Who sets it all up?",
          a: "We do. We pair the printer, set up the cabin phone and train your operators. After that, help is a WhatsApp message away.",
        },
        x.faq,
        {
          q: `We have one plant near ${c.twoPlants[0]} and another near ${c.twoPlants[1]}. Can we see both?`,
          a: "Yes. Each plant has its own challan series and cash book, and you see them together on one dashboard.",
        },
        {
          q: "Can the challan print in Marathi?",
          a: "Yes. Challans print in Marathi or English on any 58 mm or 80 mm Bluetooth thermal printer. The slip prints as an image, so Marathi letters come out right.",
        },
        {
          q: "Our operators aren't used to phones. Will they manage?",
          a: "The cabin app is in Marathi by default, with big buttons. A normal trip is four taps: vehicle, customer, material, weight.",
        },
      ],
    },
    cta: {
      title: "See it with your own trucks and rates",
      body: "Tell us where your plant is. We'll show you a demo with your materials and customers, then set everything up for you.",
      button: "Book a demo on WhatsApp",
      message: `Hi, I run a stone crusher near ${c.short} and would like a CrusherDesk demo.`,
    },
  };
  return finish(copy, x, src, "Sources");
}

function mrCopy(c: CityInput["mr"], x: Extra, src: CityInput): CityCopy {
  const copy: CityCopy = {
    htmlLang: "mr",
    title: `${c.name}मधील स्टोन क्रशरसाठी सॉफ्टवेअर | CrusherDesk`,
    description: `${c.descPlaces} येथील स्टोन क्रशरसाठी ट्रिप नोंद, मराठी चलन, उधारी आणि रोख वही. इंटरनेटशिवाय चालतं. सगळा सेटअप आम्ही करून देतो.`,
    crumb: c.short,
    home: "मुखपृष्ठ",
    hero: {
      title: `${c.name}मधील स्टोन क्रशरसाठी सॉफ्टवेअर`,
      body: `${c.span}: प्रत्येक ट्रिपची नोंद ३० सेकंदांत, मराठी चलन, आणि प्रत्येक ग्राहकाची उधारी एकाच ठिकाणी. सगळा सेटअप आम्ही करून देतो.`,
      primary: "WhatsApp वर डेमो बुक करा",
      secondary: "सुरुवात कशी होते",
      phoneAlt: "फोनवर मराठीतील नवीन ट्रिप स्क्रीन, गाडी नंबर बटणांच्या रूपात",
    },
    local: {
      title: `${c.short} परिसरातील क्रशरच्या कामासाठी बनवलेलं`,
      items: [
        x.local,
        {
          problem: "गेटवर टिप्परची रांग लागते",
          answer:
            "शेवटच्या आठ गाड्या एका टॅपवर, आणि रिकाम्या गाडीचं वजन आधीच भरलेलं. एक ट्रिप ३० सेकंदांच्या आत, त्यामुळे रांग पुढे सरकत राहते.",
        },
        {
          problem: "बिल्डर, रस्त्यांचे कंत्राटदार आणि रेडी-मिक्स प्लांट उधारीवर माल घेतात",
          answer:
            "प्रत्येक ग्राहकासाठी क्रेडिट मर्यादा आणि दिवस ठरवा. मर्यादा ओलांडली की CrusherDesk ऑपरेटरला सावध करतं किंवा ट्रिप थांबवतं, आणि महिन्याभराच्या ट्रिप्सचं एक बिल तयार करतं, GST किंवा बिगर-GST.",
        },
        {
          problem: "गावापासून दूरच्या खाणींवर नेटवर्क कमी असतं",
          answer: "नेटवर्क नसतानाही ट्रिप सेव्ह होते आणि चलन छापलं जातं. नेटवर्क आल्यावर सगळं आपोआप सर्व्हरवर जातं.",
        },
        {
          problem: "तुम्ही दिवसभर प्लांटवर नसता",
          answer:
            "आजच्या ट्रिप्स, ब्रास, रोख आणि उधारी फोनवर पाहा. छापल्यानंतरचे बदल आणि रोखीतील फरक ऑपरेटरच्या नावासह दिसतात.",
        },
        {
          problem: "प्रत्येक लोडसाठी जुळणारा रॉयल्टी पास लागतो",
          answer:
            "पासचा QR स्कॅन करा. एकच पास दोनदा वापरला तर लगेच समजतं, आणि ट्रिपपेक्षा कमी ब्रासचा पास खूण केला जातो.",
        },
      ],
    },
    owner: {
      title: "प्लांटवर न जाता सगळं समजतं",
      body: "फोन किंवा लॅपटॉपवर डॅशबोर्ड उघडा: आजच्या किंवा कोणत्याही दिवसाच्या ट्रिप्स, ब्रास, विक्री, रोख आणि उधारी, एका प्लांटची किंवा सगळ्यांची.",
      alt: "आजच्या ट्रिप्स, ब्रास, विक्री, उधारी आणि रोख दाखवणारा CrusherDesk डॅशबोर्ड",
    },
    areas: {
      title: `${c.district}त कुठेही`,
      body: `तुमचा प्लांट ${c.district}त कुठेही असो, आम्ही CrusherDesk सुरू करून देतो आणि ऑपरेटरना शिकवतो.`,
      places: c.places,
    },
    start: {
      title: "सुरुवात कशी होते",
      steps: [
        { title: "WhatsApp वर डेमो", body: "आम्हाला मेसेज करा. तुमच्याच माल आणि दरांसह आम्ही CrusherDesk दाखवतो." },
        {
          title: "तुमच्या याद्या पाठवा",
          body: "ग्राहक, गाड्या, माल आणि दर Excel मध्ये. पहिल्या दिवसाआधी आम्ही ते भरून देतो.",
        },
        {
          title: "सेटअप आम्ही करतो",
          body: "ब्लूटूथ प्रिंटर जोडतो, केबिनचा फोन तयार करतो आणि ऑपरेटरना मराठीत शिकवतो.",
        },
        { title: "पहिली खरी ट्रिप", body: "पहिली खरी ट्रिप बरोबर छापली गेली की तुम्ही सुरू." },
      ],
    },
    faq: {
      title: `${c.short} परिसरातील क्रशर मालकांचे प्रश्न`,
      items: [
        {
          q: "सगळा सेटअप कोण करतं?",
          a: "आम्ही. प्रिंटर जोडणं, केबिनचा फोन तयार करणं आणि ऑपरेटरना शिकवणं, सगळं आम्ही करतो. त्यानंतर मदतीसाठी एक WhatsApp मेसेज पुरेसा.",
        },
        x.faq,
        {
          q: `आमचा एक प्लांट ${c.twoPlants[0]}जवळ आणि दुसरा ${c.twoPlants[1]}जवळ आहे. दोन्ही एकत्र पाहता येतील का?`,
          a: "हो. प्रत्येक प्लांटची स्वतःची चलन मालिका आणि रोख वही असते, आणि दोन्ही एकाच डॅशबोर्डवर दिसतात.",
        },
        {
          q: "चलन मराठीत छापता येतं का?",
          a: "हो. कोणत्याही ५८ मिमी किंवा ८० मिमी ब्लूटूथ थर्मल प्रिंटरवर चलन मराठी किंवा इंग्रजीत छापलं जातं. चलन चित्र म्हणून छापलं जातं, त्यामुळे मराठी अक्षरं बरोबर येतात.",
        },
        {
          q: "आमच्या ऑपरेटरना फोनची सवय नाही. त्यांना जमेल का?",
          a: "केबिन ॲप मुळात मराठीत आहे, मोठ्या बटणांसह. नेहमीची ट्रिप चार टॅपमध्ये: गाडी, ग्राहक, माल, वजन.",
        },
      ],
    },
    cta: {
      title: "तुमच्याच गाड्या आणि दरांसह पाहा",
      body: "तुमचा प्लांट कुठे आहे ते सांगा. तुमचा माल आणि ग्राहक घेऊन आम्ही डेमो दाखवतो, आणि मग सगळा सेटअप करून देतो.",
      button: "WhatsApp वर डेमो बुक करा",
      message: `नमस्कार, माझा ${c.short}जवळ स्टोन क्रशर आहे. मला CrusherDesk चा डेमो पाहायचा आहे.`,
    },
  };
  return finish(copy, x, src, "स्रोत");
}

// Adds the checked local facts, and drops the generic royalty point where the city's own covers it.
function finish(copy: CityCopy, x: Extra, src: CityInput, sourcesLabel: string): CityCopy {
  if (src.dropRoyalty) copy.local.items = copy.local.items.slice(0, -1);
  copy.demand = { title: x.demandTitle, items: x.demand, sourcesLabel, sources: src.sources };
  return copy;
}

const input = {
  nashik: {
    sources: [
      {
        label: "Free Press Journal, 24 Feb 2026: Nashik roads ahead of Simhastha 2027",
        href: "https://www.freepressjournal.in/pune/nashik-speeds-up-road-projects-ahead-of-simhastha-2027-1400-crore-work-on-28-roads-4-bridges-targeted-by-december",
      },
      {
        label: "Wikipedia: Mumbai–Nagpur Expressway",
        href: "https://en.wikipedia.org/wiki/Mumbai_Nagpur_Expressway",
      },
      {
        label: "Wikipedia: Surat–Chennai Expressway",
        href: "https://en.wikipedia.org/wiki/Surat%E2%80%93Chennai_Expressway",
      },
    ],
    extra: {
      en: {
        demandTitle: "Where the work is around Nashik",
        demand: [
          "Nashik city has road and bridge work worth about ₹1,400 crore under way on 28 roads and 4 bridges ahead of the 2027 Simhastha Kumbh Mela.",
          "The Samruddhi Expressway runs south of Sinnar and Igatpuri, and the whole Nagpur to Mumbai route has been open since June 2025.",
          "The planned Surat–Chennai expressway now starts at Nashik, and bids for its Nashik district packages were invited in 2026.",
        ],
        local: {
          problem: "Contractors run several sites at once",
          answer:
            "Add each customer's sites with their own rate and distance. The site fills in from the vehicle's last trip, and freight per ton-km uses that site's distance.",
        },
        faq: {
          q: "Kumbh road contractors pay at the end of the month. How do we keep track?",
          a: "Every trip goes on the contractor's account. Set a credit limit and credit days, see dues by age from 0–30 days to over a year, and turn the month's trips into one bill.",
        },
      },
      mr: {
        demandTitle: "नाशिक परिसरात काम कुठे सुरू आहे",
        demand: [
          "२०२७ च्या सिंहस्थ कुंभमेळ्यासाठी नाशिक शहरात २८ रस्ते आणि ४ पुलांचं सुमारे ₹१,४०० कोटींचं काम सुरू आहे.",
          "समृद्धी महामार्ग सिन्नर आणि इगतपुरीच्या दक्षिणेकडून जातो, आणि नागपूर ते मुंबई पूर्ण मार्ग जून २०२५ पासून सुरू आहे.",
          "प्रस्तावित सुरत–चेन्नई महामार्ग आता नाशिकपासून सुरू होतो, आणि त्याच्या नाशिक जिल्ह्यातील टप्प्यांसाठी २०२६ मध्ये निविदा मागवल्या गेल्या.",
        ],
        local: {
          problem: "कंत्राटदारांच्या एकाच वेळी अनेक साइट्स असतात",
          answer:
            "प्रत्येक ग्राहकाच्या साइट्स त्यांच्या स्वतःच्या दर आणि अंतरासह जोडा. गाडीच्या मागच्या ट्रिपवरून साइट आपोआप भरली जाते, आणि टन-किमी भाडं त्या साइटच्या अंतरावरून मोजलं जातं.",
        },
        faq: {
          q: "कुंभाच्या रस्त्यांचे कंत्राटदार महिनाअखेरीस पैसे देतात. हिशोब कसा ठेवायचा?",
          a: "प्रत्येक ट्रिप कंत्राटदाराच्या खात्यावर जाते. क्रेडिट मर्यादा आणि दिवस ठरवा, ०–३० दिवसांपासून वर्षाहून जुन्या उधारीपर्यंत थकबाकी वयानुसार पाहा, आणि महिन्याच्या ट्रिप्सचं एक बिल बनवा.",
        },
      },
    },
    en: {
      name: "Nashik",
      short: "Nashik",
      district: "Nashik district",
      span: "From Sinnar to Igatpuri and Niphad to Malegaon",
      descPlaces: "Nashik, Sinnar, Igatpuri, Niphad and Malegaon",
      twoPlants: ["Sinnar", "Igatpuri"],
      places: [
        "Nashik",
        "Sinnar",
        "Igatpuri",
        "Trimbakeshwar",
        "Niphad",
        "Dindori",
        "Chandwad",
        "Yeola",
        "Malegaon",
        "Nandgaon",
        "Satana",
        "Kalwan",
        "Deola",
        "Peth",
        "Surgana",
      ],
    },
    mr: {
      name: "नाशिक",
      short: "नाशिक",
      district: "नाशिक जिल्ह्या",
      span: "सिन्नर ते इगतपुरी, निफाड ते मालेगाव",
      descPlaces: "नाशिक, सिन्नर, इगतपुरी, निफाड आणि मालेगाव",
      twoPlants: ["सिन्नर", "इगतपुरी"],
      places: [
        "नाशिक",
        "सिन्नर",
        "इगतपुरी",
        "त्र्यंबकेश्वर",
        "निफाड",
        "दिंडोरी",
        "चांदवड",
        "येवला",
        "मालेगाव",
        "नांदगाव",
        "सटाणा",
        "कळवण",
        "देवळा",
        "पेठ",
        "सुरगाणा",
      ],
    },
  },
  ahilyanagar: {
    sources: [
      {
        label: "Wikipedia: Mumbai–Nagpur Expressway",
        href: "https://en.wikipedia.org/wiki/Mumbai_Nagpur_Expressway",
      },
      {
        label: "Wikipedia: Surat–Chennai Expressway",
        href: "https://en.wikipedia.org/wiki/Surat%E2%80%93Chennai_Expressway",
      },
    ],
    extra: {
      en: {
        demandTitle: "Where the work is around Ahilyanagar",
        demand: [
          "The Samruddhi Expressway crosses the north of the district, with an interchange near Shirdi and Kopargaon that meets NH 752G.",
          "The planned Surat–Chennai expressway is to run from Nashik through Ahilyanagar towards Solapur. In 2026 it was at the design and land acquisition stage.",
        ],
        local: {
          problem: "Not every plant has a weighbridge",
          answer:
            "A plant can run in brass-only mode. The operator picks the vehicle and the brass comes from its capacity, with a quick edit for a part load.",
        },
        faq: {
          q: "Customers ask for brass, but the weighbridge shows kilograms. Who does the maths?",
          a: "CrusherDesk does. It turns net weight into brass with each material's tons per brass, so the rate is charged on the right quantity. You can sell each material by brass, ton or cft.",
        },
      },
      mr: {
        demandTitle: "अहिल्यानगर परिसरात काम कुठे सुरू आहे",
        demand: [
          "समृद्धी महामार्ग जिल्ह्याच्या उत्तर भागातून जातो, आणि शिर्डी–कोपरगावजवळील इंटरचेंज राष्ट्रीय महामार्ग ७५२G ला जोडतो.",
          "प्रस्तावित सुरत–चेन्नई महामार्ग नाशिकहून अहिल्यानगरमार्गे सोलापूरकडे जाणार आहे. २०२६ मध्ये तो आराखडा आणि भूसंपादनाच्या टप्प्यावर होता.",
        ],
        local: {
          problem: "प्रत्येक प्लांटवर वजनकाटा नसतो",
          answer:
            "प्लांट फक्त-ब्रास पद्धतीने चालवता येतो. ऑपरेटर गाडी निवडतो आणि गाडीच्या क्षमतेवरून ब्रास भरला जातो. अर्धा लोड असेल तर लगेच बदलता येतो.",
        },
        faq: {
          q: "ग्राहक ब्रासमध्ये विचारतात, पण वजनकाटा किलो दाखवतो. हिशोब कोण करतं?",
          a: "CrusherDesk करतं. प्रत्येक मालाच्या टन-प्रति-ब्रासवरून निव्वळ वजनाचं ब्रासमध्ये रूपांतर होतं, त्यामुळे दर योग्य प्रमाणावर लागतो. प्रत्येक माल ब्रास, टन किंवा cft मध्ये विकता येतो.",
        },
      },
    },
    en: {
      name: "Ahilyanagar (Ahmednagar)",
      short: "Ahilyanagar",
      district: "Ahilyanagar district",
      span: "From Sangamner to Shrigonda and Akole to Jamkhed",
      descPlaces: "Ahilyanagar (Ahmednagar), Sangamner, Shrirampur, Rahuri and Shrigonda",
      twoPlants: ["Sangamner", "Shrigonda"],
      places: [
        "Ahilyanagar",
        "Sangamner",
        "Akole",
        "Kopargaon",
        "Rahata",
        "Shrirampur",
        "Rahuri",
        "Newasa",
        "Shevgaon",
        "Pathardi",
        "Parner",
        "Shrigonda",
        "Karjat",
        "Jamkhed",
      ],
    },
    mr: {
      name: "अहिल्यानगर (अहमदनगर)",
      short: "अहिल्यानगर",
      district: "अहिल्यानगर जिल्ह्या",
      span: "संगमनेर ते श्रीगोंदा, अकोले ते जामखेड",
      descPlaces: "अहिल्यानगर (अहमदनगर), संगमनेर, श्रीरामपूर, राहुरी आणि श्रीगोंदा",
      twoPlants: ["संगमनेर", "श्रीगोंदा"],
      places: [
        "अहिल्यानगर",
        "संगमनेर",
        "अकोले",
        "कोपरगाव",
        "राहाता",
        "श्रीरामपूर",
        "राहुरी",
        "नेवासा",
        "शेवगाव",
        "पाथर्डी",
        "पारनेर",
        "श्रीगोंदा",
        "कर्जत",
        "जामखेड",
      ],
    },
  },
  satara: {
    sources: [
      {
        label: "Free Press Journal, 17 Feb 2026: Pune–Kolhapur NH-48 upgrade",
        href: "https://www.freepressjournal.in/pune/good-news-pune-kolhapur-travel-time-to-be-cut-in-half-as-nh-48-upgrade-nears-completion",
      },
    ],
    dropRoyalty: true,
    extra: {
      en: {
        demandTitle: "Where the work is around Satara and Karad",
        demand: [
          "NH-48 is being widened to six lanes between Pune, Satara and Kolhapur, with bypasses around Satara and Karad. The flyovers between the two towns were in their final stages in early 2026.",
          "A new tunnel is planned at Khambatki Ghat to take heavy vehicles off its steep slopes and sharp curves.",
        ],
        local: {
          problem: "Highway jobs need royalty kept straight",
          answer:
            "Choose per-trip passes or bulk royalty for each plant. Per-trip plants scan each pass, and bulk plants get a dashboard alert when the royalty balance runs low.",
        },
        faq: {
          q: "One highway contractor buys from us every day. Can the month go on one bill?",
          a: "Yes. Pick the customer and the dates, and CrusherDesk turns those trips into one GST or non-GST bill. A trip can't go into two bills.",
        },
      },
      mr: {
        demandTitle: "सातारा–कराड परिसरात काम कुठे सुरू आहे",
        demand: [
          "पुणे, सातारा आणि कोल्हापूरदरम्यान राष्ट्रीय महामार्ग ४८ सहा पदरी होत आहे, आणि सातारा व कराडला बायपास होत आहेत. २०२६ च्या सुरुवातीला दोन्ही शहरांदरम्यानचे उड्डाणपूल शेवटच्या टप्प्यात होते.",
          "अवजड वाहनांना तीव्र उतार आणि धोकादायक वळणं टाळता यावीत म्हणून खंबाटकी घाटात नवा बोगदा प्रस्तावित आहे.",
        ],
        local: {
          problem: "महामार्गाच्या कामासाठी रॉयल्टीचा हिशोब नीट लागतो",
          answer:
            "प्रत्येक प्लांटसाठी ट्रिपनिहाय पास किंवा एकरकमी रॉयल्टी निवडा. ट्रिपनिहाय प्लांटवर प्रत्येक पास स्कॅन होतो, आणि एकरकमी रॉयल्टीच्या प्लांटवर शिल्लक कमी झाली की डॅशबोर्डवर सूचना येते.",
        },
        faq: {
          q: "महामार्गाचा एक कंत्राटदार रोज आमच्याकडून माल घेतो. महिन्याचं एकच बिल करता येईल का?",
          a: "हो. ग्राहक आणि तारखा निवडा, आणि CrusherDesk त्या ट्रिप्सचं एक GST किंवा बिगर-GST बिल बनवतं. एक ट्रिप दोन बिलांमध्ये जाऊ शकत नाही.",
        },
      },
    },
    en: {
      name: "Satara and Karad",
      short: "Satara",
      district: "Satara district",
      span: "From Karad to Wai and Phaltan to Patan",
      descPlaces: "Satara, Karad, Wai, Phaltan and Koregaon",
      twoPlants: ["Karad", "Phaltan"],
      places: [
        "Satara",
        "Karad",
        "Wai",
        "Khandala",
        "Phaltan",
        "Koregaon",
        "Khatav",
        "Man",
        "Patan",
        "Jaoli",
        "Mahabaleshwar",
      ],
    },
    mr: {
      name: "सातारा आणि कराड",
      short: "सातारा",
      district: "सातारा जिल्ह्या",
      span: "कराड ते वाई, फलटण ते पाटण",
      descPlaces: "सातारा, कराड, वाई, फलटण आणि कोरेगाव",
      twoPlants: ["कराड", "फलटण"],
      places: [
        "सातारा",
        "कराड",
        "वाई",
        "खंडाळा",
        "फलटण",
        "कोरेगाव",
        "खटाव",
        "माण",
        "पाटण",
        "जावळी",
        "महाबळेश्वर",
      ],
    },
  },
  kolhapur: {
    sources: [
      {
        label: "NBM&CW, 12 Feb 2026: Panchaganga elevated corridor on NH-48",
        href: "https://www.nbmcw.com/news/rs-913-70-cr-six-lane-flyover-over-panchaganga-river-approved-on-nh-48-in-kolhapur.html",
      },
      {
        label: "NBM&CW, 25 Nov 2022: Kagal–Satara six-laning",
        href: "https://www.nbmcw.com/news/roads-highways/nhai-starts-work-on-rs2-000-cr-kagal-satara-stretch-of-highway.html",
      },
    ],
    extra: {
      en: {
        demandTitle: "Where the work is around Kolhapur",
        demand: [
          "In February 2026 the Centre approved a ₹913.70 crore six-lane elevated corridor on NH-48 over the flood-prone Panchaganga belt near Kolhapur.",
          "The Kagal–Satara stretch of NH-48 is being widened to six lanes under Bharatmala, a project of about ₹2,000 crore.",
        ],
        local: {
          problem: "Buyers from across the Karnataka border",
          answer:
            "Save each customer's state. When it differs from your plant's, the bill charges IGST instead of CGST and SGST.",
        },
        faq: {
          q: "Some buyers pay cash at the gate and others pay monthly. Can one plant handle both?",
          a: "Yes. Each customer's usual payment mode comes up on the trip. Cash taken at the gate goes against that trip, and anything left stays on their account.",
        },
      },
      mr: {
        demandTitle: "कोल्हापूर परिसरात काम कुठे सुरू आहे",
        demand: [
          "फेब्रुवारी २०२६ मध्ये केंद्राने कोल्हापूरजवळ पुराचा धोका असलेल्या पंचगंगा पट्ट्यावर राष्ट्रीय महामार्ग ४८ वरील ₹९१३.७० कोटींच्या सहा पदरी उन्नत मार्गाला मंजुरी दिली.",
          "राष्ट्रीय महामार्ग ४८ चा कागल–सातारा टप्पा भारतमाला योजनेत सुमारे ₹२,००० कोटी खर्चून सहा पदरी होत आहे.",
        ],
        local: {
          problem: "कर्नाटक सीमेपलीकडचे ग्राहक",
          answer:
            "प्रत्येक ग्राहकाचं राज्य नोंदवा. ते तुमच्या प्लांटच्या राज्यापेक्षा वेगळं असेल तर बिलावर CGST आणि SGST ऐवजी IGST लागतो.",
        },
        faq: {
          q: "काही ग्राहक गेटवर रोख देतात, तर काही महिन्याला. एकाच प्लांटवर दोन्ही चालेल का?",
          a: "हो. ट्रिपवर ग्राहकाची नेहमीची पेमेंट पद्धत आपोआप येते. गेटवर घेतलेली रोख त्या ट्रिपवर जमा होते, आणि उरलेली रक्कम त्यांच्या खात्यावर राहते.",
        },
      },
    },
    en: {
      name: "Kolhapur",
      short: "Kolhapur",
      district: "Kolhapur district",
      span: "From Ichalkaranji to Gadhinglaj and Kagal to Panhala",
      descPlaces: "Kolhapur, Ichalkaranji, Kagal, Gadhinglaj and Panhala",
      twoPlants: ["Kagal", "Gadhinglaj"],
      places: [
        "Kolhapur",
        "Karveer",
        "Ichalkaranji",
        "Hatkanangale",
        "Shirol",
        "Kagal",
        "Panhala",
        "Shahuwadi",
        "Radhanagari",
        "Bhudargad",
        "Ajra",
        "Gadhinglaj",
        "Chandgad",
        "Gaganbawada",
      ],
    },
    mr: {
      name: "कोल्हापूर",
      short: "कोल्हापूर",
      district: "कोल्हापूर जिल्ह्या",
      span: "इचलकरंजी ते गडहिंग्लज, कागल ते पन्हाळा",
      descPlaces: "कोल्हापूर, इचलकरंजी, कागल, गडहिंग्लज आणि पन्हाळा",
      twoPlants: ["कागल", "गडहिंग्लज"],
      places: [
        "कोल्हापूर",
        "करवीर",
        "इचलकरंजी",
        "हातकणंगले",
        "शिरोळ",
        "कागल",
        "पन्हाळा",
        "शाहूवाडी",
        "राधानगरी",
        "भुदरगड",
        "आजरा",
        "गडहिंग्लज",
        "चंदगड",
        "गगनबावडा",
      ],
    },
  },
  sambhajinagar: {
    sources: [
      {
        label: "NICDC: Shendra–Bidkin Industrial Area",
        href: "https://nicdc.in/projects/4-projects-developed/shendra-bidkin-industrial-area-maharashtra",
      },
      {
        label: "Wikipedia: Mumbai–Nagpur Expressway",
        href: "https://en.wikipedia.org/wiki/Mumbai_Nagpur_Expressway",
      },
    ],
    extra: {
      en: {
        demandTitle: "Where the work is around Chhatrapati Sambhajinagar",
        demand: [
          "AURIC, the Shendra–Bidkin industrial city on the Delhi–Mumbai Industrial Corridor, has its Shendra phase almost sold out. Toyota Kirloskar, JSW Green Mobility and Ather Energy are among its investors.",
          "The Samruddhi Expressway has interchanges at Shendra MIDC, the city, Verul, Lasur and Vaijapur.",
        ],
        local: {
          problem: "Factory builders want GST invoices, village buyers don't",
          answer:
            "Mark each customer GST or non-GST. Factory projects get a tax invoice with their GSTIN, and local buyers get a plain bill.",
        },
        faq: {
          q: "Does the GST invoice carry HSN codes?",
          a: "Yes. Each line carries the material's HSN code and GST rate, and one bill can mix rates if a material's GST changed during the month.",
        },
      },
      mr: {
        demandTitle: "छत्रपती संभाजीनगर परिसरात काम कुठे सुरू आहे",
        demand: [
          "दिल्ली–मुंबई औद्योगिक कॉरिडॉरवरील शेंद्रा–बिडकिन औद्योगिक शहर (ऑरिक) यातील शेंद्रा टप्पा जवळपास पूर्ण विकला गेला आहे. टोयोटा किर्लोस्कर, JSW ग्रीन मोबिलिटी आणि एथर एनर्जी हे त्याचे काही गुंतवणूकदार आहेत.",
          "समृद्धी महामार्गावर शेंद्रा MIDC, शहर, वेरूळ, लासूर आणि वैजापूर येथे इंटरचेंज आहेत.",
        ],
        local: {
          problem: "कारखान्यांच्या बांधकामाला GST बिल हवं, गावातल्या ग्राहकांना नाही",
          answer:
            "प्रत्येक ग्राहक GST किंवा बिगर-GST म्हणून नोंदवा. कारखान्यांच्या प्रकल्पांना त्यांच्या GSTIN सह टॅक्स इनव्हॉइस मिळतं, आणि स्थानिक ग्राहकांना साधं बिल.",
        },
        faq: {
          q: "GST बिलावर HSN कोड येतो का?",
          a: "हो. प्रत्येक ओळीवर मालाचा HSN कोड आणि GST दर येतो, आणि महिन्याच्या मध्येच एखाद्या मालाचा GST बदलला तरी एका बिलात वेगवेगळे दर चालतात.",
        },
      },
    },
    en: {
      name: "Chhatrapati Sambhajinagar (Aurangabad)",
      short: "Chhatrapati Sambhajinagar",
      district: "Chhatrapati Sambhajinagar district",
      span: "From Waluj to Paithan and Kannad to Sillod",
      descPlaces: "Chhatrapati Sambhajinagar (Aurangabad), Waluj, Paithan, Gangapur and Sillod",
      twoPlants: ["Waluj", "Paithan"],
      places: [
        "Chhatrapati Sambhajinagar",
        "Waluj",
        "Gangapur",
        "Vaijapur",
        "Kannad",
        "Khuldabad",
        "Phulambri",
        "Sillod",
        "Soegaon",
        "Paithan",
      ],
    },
    mr: {
      name: "छत्रपती संभाजीनगर (औरंगाबाद)",
      short: "छत्रपती संभाजीनगर",
      district: "छत्रपती संभाजीनगर जिल्ह्या",
      span: "वाळूज ते पैठण, कन्नड ते सिल्लोड",
      descPlaces: "छत्रपती संभाजीनगर (औरंगाबाद), वाळूज, पैठण, गंगापूर आणि सिल्लोड",
      twoPlants: ["वाळूज", "पैठण"],
      places: [
        "छत्रपती संभाजीनगर",
        "वाळूज",
        "गंगापूर",
        "वैजापूर",
        "कन्नड",
        "खुलताबाद",
        "फुलंब्री",
        "सिल्लोड",
        "सोयगाव",
        "पैठण",
      ],
    },
  },
  mumbai: {
    sources: [
      {
        label: "Wikipedia: Mumbai–Nagpur Expressway",
        href: "https://en.wikipedia.org/wiki/Mumbai_Nagpur_Expressway",
      },
      {
        label: "Free Press Journal, 8 May 2026: Virar–Alibaug corridor phase 1",
        href: "https://www.freepressjournal.in/mumbai/maharashtra-approves-phase-1-of-14-lane-virar-alibaug-multi-modal-corridor-all-about-the-31793-crore-mega-project",
      },
    ],
    extra: {
      en: {
        demandTitle: "Where the work is around Mumbai",
        demand: [
          "The Samruddhi Expressway starts at Amane near Bhiwandi, with an interchange at Shahapur, and has been open all the way to Nagpur since June 2025.",
          "In May 2026 the state approved phase 1 of the Virar–Alibaug multimodal corridor: 96 km from Navghar in Vasai to Balavali in Pen, through Bhiwandi, Kalyan, Ambernath, Panvel and Uran talukas, linking JNPA and Navi Mumbai airport.",
        ],
        local: {
          problem: "Ready-mix plants buy by the ton, small buyers by the brass",
          answer: "Set each material's selling unit to brass, ton or cft, and its rates follow that unit.",
        },
        faq: {
          q: "We use hired trucks as well as our own. Can we track what we owe the transporter?",
          a: "Yes. Mark each vehicle as your own, the customer's or hired. Set a transporter's freight per trip, per unit or per ton-km, and each trip adds to what you owe them.",
        },
      },
      mr: {
        demandTitle: "मुंबई परिसरात काम कुठे सुरू आहे",
        demand: [
          "समृद्धी महामार्ग भिवंडीजवळच्या आमणे येथून सुरू होतो, शहापूर येथे इंटरचेंज आहे, आणि जून २०२५ पासून नागपूरपर्यंत पूर्ण सुरू आहे.",
          "मे २०२६ मध्ये राज्याने विरार–अलिबाग बहुउद्देशीय मार्गिकेच्या पहिल्या टप्प्याला मंजुरी दिली: वसईतील नवघर ते पेणमधील बळवली असा ९६ किमी मार्ग, भिवंडी, कल्याण, अंबरनाथ, पनवेल आणि उरण तालुक्यांतून, JNPA आणि नवी मुंबई विमानतळाला जोडणारा.",
        ],
        local: {
          problem: "रेडी-मिक्स प्लांट टनाने घेतात, छोटे ग्राहक ब्रासने",
          answer: "प्रत्येक मालाचं विक्री एकक ब्रास, टन किंवा cft ठेवा, आणि त्याचे दर त्याच एककाप्रमाणे लागतात.",
        },
        faq: {
          q: "आमच्या स्वतःच्या गाड्यांसोबत भाड्याच्या गाड्याही आहेत. ट्रान्सपोर्टरचं देणं समजेल का?",
          a: "हो. प्रत्येक गाडी स्वतःची, ग्राहकाची किंवा भाड्याची म्हणून नोंदवा. ट्रान्सपोर्टरचं भाडं प्रति ट्रिप, प्रति एकक किंवा प्रति टन-किमी ठरवा, आणि प्रत्येक ट्रिपबरोबर त्याचं देणं वाढत जातं.",
        },
      },
    },
    en: {
      name: "Mumbai, Thane and Navi Mumbai",
      short: "Mumbai",
      district: "the Mumbai region",
      span: "From Bhiwandi to Panvel and Kalyan to Vasai-Virar",
      descPlaces: "Mumbai, Thane, Navi Mumbai, Bhiwandi and Panvel",
      twoPlants: ["Bhiwandi", "Panvel"],
      places: [
        "Thane",
        "Bhiwandi",
        "Kalyan",
        "Ambernath",
        "Badlapur",
        "Shahapur",
        "Murbad",
        "Navi Mumbai",
        "Panvel",
        "Uran",
        "Karjat",
        "Khalapur",
        "Pen",
        "Vasai-Virar",
        "Palghar",
      ],
    },
    mr: {
      name: "मुंबई, ठाणे आणि नवी मुंबई",
      short: "मुंबई",
      district: "मुंबई परिसरा",
      span: "भिवंडी ते पनवेल, कल्याण ते वसई-विरार",
      descPlaces: "मुंबई, ठाणे, नवी मुंबई, भिवंडी आणि पनवेल",
      twoPlants: ["भिवंडी", "पनवेल"],
      places: [
        "ठाणे",
        "भिवंडी",
        "कल्याण",
        "अंबरनाथ",
        "बदलापूर",
        "शहापूर",
        "मुरबाड",
        "नवी मुंबई",
        "पनवेल",
        "उरण",
        "कर्जत",
        "खालापूर",
        "पेण",
        "वसई-विरार",
        "पालघर",
      ],
    },
  },
} satisfies Record<string, CityInput>;

const built = Object.fromEntries(
  Object.entries(input).map(([key, c]) => [
    key,
    { en: enCopy(c.en, c.extra.en, c), mr: mrCopy(c.mr, c.extra.mr, c) },
  ]),
) as Record<keyof typeof input, Record<Lang, CityCopy>>;

export const cities: Record<"pune" | keyof typeof input, Record<Lang, CityCopy>> = { pune, ...built };
export type CityKey = keyof typeof cities;
