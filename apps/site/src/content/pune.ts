// Pune and Pimpri-Chinchwad page. Same rule as copy.ts: every product claim matches what CrusherDesk
// does today, no prices, no testimonials, and no customers or plants named as if they were real.
import type { Lang } from "./copy.ts";

const en = {
  htmlLang: "en-IN",
  title: "Stone crusher software in Pune and Pimpri-Chinchwad | CrusherDesk",
  description:
    "Trip entry, Marathi challans, customer credit and a cash book for stone crushers in Pune, Pimpri-Chinchwad, Chakan, Talegaon and Wagholi. Works without internet. We set up and train at your plant.",
  crumb: "Pune and Pimpri-Chinchwad",
  home: "Home",
  hero: {
    title: "Stone crusher software for Pune and Pimpri-Chinchwad",
    body: "For crushers from Chakan to Wagholi and Talegaon to Saswad. Record each trip in under 30 seconds, print the challan in Marathi, and keep every builder's and ready-mix plant's dues in one place. We come to your plant to set it up.",
    primary: "Book a demo on WhatsApp",
    secondary: "How we get you started",
    phoneAlt: "CrusherDesk new trip screen on a phone, with vehicle numbers as buttons",
  },
  local: {
    title: "Built for how crushers around Pune work",
    items: [
      {
        problem: "Tippers queue up when construction is in full swing",
        answer:
          "The last eight vehicles are one tap away and the tare is already filled in. A trip takes under 30 seconds, so the line keeps moving.",
      },
      {
        problem: "Builders and ready-mix plants buy on credit",
        answer:
          "Set a credit limit and credit days for each customer. CrusherDesk warns the operator or stops the trip when they go over, and turns a month of trips into one bill, GST or non-GST.",
      },
      {
        problem: "Quarries out in the hills have weak signal",
        answer:
          "Trips save and challans print with no network. Everything goes up to the server when the signal comes back.",
      },
      {
        problem: "You live in the city and the plant is an hour away",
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
    title: "Anywhere around Pune and PCMC",
    body: "Wherever your plant is in Pune district, we come to it to set up CrusherDesk and train your operators.",
    places: [
      "Pimpri-Chinchwad",
      "Chakan",
      "Talegaon Dabhade",
      "Dehu Road",
      "Maval",
      "Mulshi",
      "Pirangut",
      "Wagholi",
      "Lonikand",
      "Shikrapur",
      "Ranjangaon",
      "Shirur",
      "Uruli Kanchan",
      "Saswad",
      "Bhor",
      "Rajgurunagar",
    ],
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
        title: "Setup at your plant",
        body: "We pair your Bluetooth printer, set up the cabin phone and train your operators in Marathi.",
      },
      {
        title: "First real trip",
        body: "You go live when the first real trip prints correctly.",
      },
    ],
  },
  faq: {
    title: "Questions from crusher owners around Pune",
    items: [
      {
        q: "Do you come to our plant?",
        a: "Yes. Setup happens at your plant: we pair the printer, set up the cabin phone and train your operators. After that, help is a WhatsApp message away.",
      },
      {
        q: "We have one plant near Chakan and another near Wagholi. Can we see both?",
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
      {
        q: "What happens when the internet goes down at the quarry?",
        a: "Nothing changes in the cabin. Trips are saved on the phone, challan numbers come from a block reserved for that phone, and slips print as usual. Everything goes up when the network is back.",
      },
    ],
  },
  cta: {
    title: "See it with your own trucks and rates",
    body: "Tell us where your plant is. We'll show you a demo with your materials and customers, then set it up at your gate.",
    button: "Book a demo on WhatsApp",
    message: "Hi, I run a stone crusher near Pune and would like a CrusherDesk demo.",
  },
};

export type PuneCopy = typeof en;

const mr: PuneCopy = {
  htmlLang: "mr",
  title: "पुणे आणि पिंपरी-चिंचवडमधील स्टोन क्रशरसाठी सॉफ्टवेअर | CrusherDesk",
  description:
    "पुणे, पिंपरी-चिंचवड, चाकण, तळेगाव आणि वाघोलीतील स्टोन क्रशरसाठी ट्रिप नोंद, मराठी चलन, उधारी आणि रोख वही. इंटरनेटशिवाय चालतं. आम्ही प्लांटवर येऊन सेटअप आणि ट्रेनिंग देतो.",
  crumb: "पुणे आणि पिंपरी-चिंचवड",
  home: "मुखपृष्ठ",
  hero: {
    title: "पुणे आणि पिंपरी-चिंचवडमधील स्टोन क्रशरसाठी सॉफ्टवेअर",
    body: "चाकण ते वाघोली, तळेगाव ते सासवड: प्रत्येक ट्रिपची नोंद ३० सेकंदांत, मराठी चलन, आणि बिल्डर व रेडी-मिक्स ग्राहकांची उधारी एकाच ठिकाणी. सेटअपसाठी आम्ही तुमच्या प्लांटवर येतो.",
    primary: "WhatsApp वर डेमो बुक करा",
    secondary: "सुरुवात कशी होते",
    phoneAlt: "फोनवर मराठीतील नवीन ट्रिप स्क्रीन, गाडी नंबर बटणांच्या रूपात",
  },
  local: {
    title: "पुण्याच्या क्रशरच्या कामासाठी बनवलेलं",
    items: [
      {
        problem: "बांधकामाच्या हंगामात टिप्परची रांग लागते",
        answer:
          "शेवटच्या आठ गाड्या एका टॅपवर, आणि रिकाम्या गाडीचं वजन आधीच भरलेलं. एक ट्रिप ३० सेकंदांच्या आत, त्यामुळे रांग पुढे सरकत राहते.",
      },
      {
        problem: "बिल्डर आणि रेडी-मिक्स प्लांट उधारीवर माल घेतात",
        answer:
          "प्रत्येक ग्राहकासाठी क्रेडिट मर्यादा आणि दिवस ठरवा. मर्यादा ओलांडली की CrusherDesk ऑपरेटरला सावध करतं किंवा ट्रिप थांबवतं, आणि महिन्याभराच्या ट्रिप्सचं एक बिल तयार करतं, GST किंवा बिगर-GST.",
      },
      {
        problem: "डोंगरातल्या खाणींवर नेटवर्क कमी असतं",
        answer: "नेटवर्क नसतानाही ट्रिप सेव्ह होते आणि चलन छापलं जातं. नेटवर्क आल्यावर सगळं आपोआप सर्व्हरवर जातं.",
      },
      {
        problem: "तुम्ही शहरात, आणि प्लांट तासाभराच्या अंतरावर",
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
    body: "फोन किंवा लॅपटॉपवर डॅशबोर्ड उघडा: आजच्या किंवा कोणत्याही दिवसाच्या ट्रिप्स, ब्रास, विक्री, रोख आणि उधारी, एका प्लांटची किंवा सगळ्या प्लांटची.",
    alt: "आजच्या ट्रिप्स, ब्रास, विक्री, उधारी आणि रोख दाखवणारा CrusherDesk डॅशबोर्ड",
  },
  areas: {
    title: "पुणे जिल्हा आणि पिंपरी-चिंचवड परिसरात कुठेही",
    body: "तुमचा प्लांट पुणे जिल्ह्यात कुठेही असो, आम्ही तिथे येऊन CrusherDesk सुरू करून देतो आणि ऑपरेटरना शिकवतो.",
    places: [
      "पिंपरी-चिंचवड",
      "चाकण",
      "तळेगाव दाभाडे",
      "देहूरोड",
      "मावळ",
      "मुळशी",
      "पिरंगुट",
      "वाघोली",
      "लोणीकंद",
      "शिक्रापूर",
      "रांजणगाव",
      "शिरूर",
      "उरुळी कांचन",
      "सासवड",
      "भोर",
      "राजगुरुनगर",
    ],
  },
  start: {
    title: "सुरुवात कशी होते",
    steps: [
      {
        title: "WhatsApp वर डेमो",
        body: "आम्हाला मेसेज करा. तुमच्याच माल आणि दरांसह आम्ही CrusherDesk दाखवतो.",
      },
      {
        title: "तुमच्या याद्या पाठवा",
        body: "ग्राहक, गाड्या, माल आणि दर Excel मध्ये. पहिल्या दिवसाआधी आम्ही ते भरून देतो.",
      },
      {
        title: "प्लांटवर सेटअप",
        body: "ब्लूटूथ प्रिंटर जोडतो, केबिनचा फोन तयार करतो आणि ऑपरेटरना मराठीत शिकवतो.",
      },
      {
        title: "पहिली खरी ट्रिप",
        body: "पहिली खरी ट्रिप बरोबर छापली गेली की तुम्ही सुरू.",
      },
    ],
  },
  faq: {
    title: "पुण्याजवळचे क्रशर मालक विचारतात ते प्रश्न",
    items: [
      {
        q: "तुम्ही आमच्या प्लांटवर येता का?",
        a: "हो. सेटअप तुमच्या प्लांटवरच होतो: प्रिंटर जोडणं, केबिनचा फोन तयार करणं आणि ऑपरेटरना शिकवणं. त्यानंतर मदतीसाठी एक WhatsApp मेसेज पुरेसा.",
      },
      {
        q: "आमचा एक प्लांट चाकणजवळ आणि एक वाघोलीजवळ आहे. दोन्ही एकत्र दिसतील का?",
        a: "हो. प्रत्येक प्लांटची स्वतंत्र चलन मालिका आणि रोख वही असते, आणि दोन्ही एकाच डॅशबोर्डवर दिसतात.",
      },
      {
        q: "चलन मराठीत छापता येतं का?",
        a: "हो. कोणत्याही 58 मिमी किंवा 80 मिमी ब्लूटूथ थर्मल प्रिंटरवर मराठी किंवा English चलन छापता येतं. चलन चित्ररूपात छापलं जातं, त्यामुळे मराठी अक्षरं बरोबर येतात.",
      },
      {
        q: "आमच्या ऑपरेटरना फोनची फारशी सवय नाही. त्यांना जमेल का?",
        a: "केबिन ॲप आधीपासून मराठीत आहे, मोठ्या बटणांसह. नेहमीची ट्रिप चार टॅपमध्ये: गाडी, ग्राहक, माल, वजन.",
      },
      {
        q: "खाणीवर इंटरनेट गेलं तर काय होतं?",
        a: "केबिनमध्ये काहीच बदलत नाही. ट्रिप्स फोनवर सेव्ह होतात, चलन नंबर त्या फोनसाठी राखून ठेवलेल्या मालिकेतून येतात, आणि चलन नेहमीसारखं छापलं जातं. नेटवर्क आल्यावर सगळं सर्व्हरवर जातं.",
      },
    ],
  },
  cta: {
    title: "तुमच्याच गाड्या आणि दरांसह पाहा",
    body: "तुमचा प्लांट कुठे आहे ते सांगा. तुमचा माल आणि ग्राहक घेऊन आम्ही डेमो दाखवतो, आणि मग तुमच्या गेटवर सेटअप करतो.",
    button: "WhatsApp वर डेमो बुक करा",
    message: "नमस्कार, माझा पुण्याजवळ स्टोन क्रशर आहे. मला CrusherDesk चा डेमो पाहायचा आहे.",
  },
};

export const pune: Record<Lang, PuneCopy> = { en, mr };
