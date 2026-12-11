// City pages beyond Pune. Same rule as copy.ts: every product claim matches what CrusherDesk does
// today, no prices, no testimonials, no plants named as if they were customers. Setup is described
// as done for the owner, without saying where it happens.
import type { Lang } from "./copy.ts";
import { type PuneCopy, pune } from "./pune.ts";

interface CityInput {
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

function enCopy(c: CityInput["en"]): PuneCopy {
  return {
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
}

function mrCopy(c: CityInput["mr"]): PuneCopy {
  return {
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
}

const input: Record<string, CityInput> = {
  nashik: {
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
};

const built = Object.fromEntries(
  Object.entries(input).map(([key, c]) => [key, { en: enCopy(c.en), mr: mrCopy(c.mr) }]),
) as Record<keyof typeof input, Record<Lang, PuneCopy>>;

export const cities = { pune, ...built } as const;
export type CityKey = keyof typeof cities;
