// Brass calculator page (/brass-calculator/, /mr/brass-calculator/). A free tool for crusher owners
// and buyers. Same rule as copy.ts: product claims match what CrusherDesk does today.
// 1 brass = 100 cubic feet = 2.8317 cubic metres (100 × 0.3048³). Tons per brass varies by material,
// so the page never states one figure as the right one: it is an input with an example default.
import type { Lang } from "./copy.ts";

export const BRASS_CFT = 100;
export const BRASS_M3 = 2.8317;
export const DEFAULT_TONS_PER_BRASS = 4.5;

const en = {
  htmlLang: "en-IN",
  title: "Brass to ton, cubic feet and cubic metre calculator | CrusherDesk",
  description:
    "Convert brass to tons, cubic feet and cubic metres for crusher material like aggregate, grit and sand. 1 brass is 100 cubic feet. Set your own tons per brass for each material.",
  crumb: "Brass calculator",
  home: "Home",
  hero: {
    title: "Brass to ton and cubic feet calculator",
    body: "Convert brass to tons, cubic feet and cubic metres. One brass is always 100 cubic feet. How many tons make a brass depends on the material, so put in the figure your plant uses.",
  },
  calc: {
    label: "Calculator",
    amount: "Quantity",
    unit: "Unit",
    tpb: "Tons per brass for this material",
    tpbHint: "4.5 is only a starting example. Change it to your plant's figure.",
    result: "That is",
    entered: "You entered",
    fact: "1 brass is always 100 cubic feet, or 2.83 cubic metres.",
    units: { brass: "Brass", ton: "Tons", cft: "Cubic feet", m3: "Cubic metres" },
  },
  how: {
    title: "How the conversion works",
    items: [
      {
        problem: "Brass to cubic feet",
        answer: "1 brass = 100 cubic feet. This is fixed, so 3.5 brass is 350 cubic feet.",
      },
      {
        problem: "Brass to cubic metres",
        answer: "1 brass = 2.83 cubic metres, because one cubic foot is 0.0283 cubic metres.",
      },
      {
        problem: "Brass to tons",
        answer:
          "Tons = brass × tons per brass. The factor changes with the material, its moisture and how tightly the truck is loaded. The surest way to find yours is to weigh a few loads of known brass on your own weighbridge.",
      },
    ],
  },
  table: {
    title: "Quick table",
    head: ["Brass", "Cubic feet", "Cubic metres"],
    rows: [0.5, 1, 2, 3, 5, 10],
  },
  product: {
    title: "Let the weighbridge do this for you",
    body: "CrusherDesk keeps a tons-per-brass figure for each material. Type the gross weight at the gate and the net weight and brass are worked out as you type, and they print on the challan.",
    link: "See how a trip works",
  },
  faq: {
    title: "Brass questions",
    items: [
      {
        q: "How many cubic feet are in 1 brass?",
        a: "100 cubic feet. Brass is a volume unit used for sand, aggregate and stone in Maharashtra.",
      },
      {
        q: "How many cubic metres are in 1 brass?",
        a: "About 2.83 cubic metres.",
      },
      {
        q: "How many tons are in 1 brass?",
        a: "It depends on the material. Dry and wet sand, 20 mm and 40 mm aggregate, grit and dust all weigh differently for the same volume. Weigh a few loads of known brass on your weighbridge and use that average.",
      },
      {
        q: "How do I convert tons to brass?",
        a: "Divide the tons by your tons-per-brass figure. With 4.5 tons per brass, 18 tons is 4 brass.",
      },
    ],
  },
  cta: {
    title: "Stop converting by hand at the gate",
    body: "We'll set up a demo with your materials and their tons-per-brass figures, and show you a day at your gate.",
    button: "Book a demo on WhatsApp",
    message: "Hi, I run a stone crusher and would like a CrusherDesk demo.",
  },
};

export type BrassCopy = typeof en;

const mr: BrassCopy = {
  htmlLang: "mr",
  title: "ब्रास ते टन, घनफूट आणि घनमीटर कॅल्क्युलेटर | CrusherDesk",
  description:
    "खडी, ग्रिट, वाळू यांसारख्या क्रशर मालाचे ब्रास टन, घनफूट आणि घनमीटरमध्ये बदला. 1 ब्रास म्हणजे 100 घनफूट. प्रत्येक मालासाठी तुमचं टन प्रति ब्रास टाका.",
  crumb: "ब्रास कॅल्क्युलेटर",
  home: "मुख्य पान",
  hero: {
    title: "ब्रास ते टन आणि घनफूट कॅल्क्युलेटर",
    body: "ब्रास, टन, घनफूट आणि घनमीटर एकमेकांत बदला. 1 ब्रास नेहमी 100 घनफूट असतो. एका ब्रासमध्ये किती टन बसतात ते मालावर अवलंबून असतं, म्हणून तुमच्या प्लांटचा आकडा टाका.",
  },
  calc: {
    label: "कॅल्क्युलेटर",
    amount: "प्रमाण",
    unit: "एकक",
    tpb: "या मालासाठी टन प्रति ब्रास",
    tpbHint: "4.5 हा फक्त सुरुवातीचा उदाहरण आकडा आहे. तुमच्या प्लांटचा आकडा टाका.",
    result: "म्हणजे",
    entered: "तुम्ही टाकलेलं",
    fact: "1 ब्रास म्हणजे नेहमी 100 घनफूट, म्हणजेच 2.83 घनमीटर.",
    units: { brass: "ब्रास", ton: "टन", cft: "घनफूट", m3: "घनमीटर" },
  },
  how: {
    title: "हिशोब कसा होतो",
    items: [
      {
        problem: "ब्रास ते घनफूट",
        answer: "1 ब्रास = 100 घनफूट. हे ठरलेलं आहे, म्हणून 3.5 ब्रास म्हणजे 350 घनफूट.",
      },
      {
        problem: "ब्रास ते घनमीटर",
        answer: "1 ब्रास = 2.83 घनमीटर, कारण 1 घनफूट म्हणजे 0.0283 घनमीटर.",
      },
      {
        problem: "ब्रास ते टन",
        answer:
          "टन = ब्रास × टन प्रति ब्रास. हा आकडा माल, त्यातला ओलावा आणि गाडी किती भरली यावर बदलतो. माहीत असलेल्या ब्रासच्या काही गाड्या तुमच्याच वजनकाट्यावर तोलून पाहणं हा सगळ्यात खात्रीचा मार्ग आहे.",
      },
    ],
  },
  table: {
    title: "झटपट तक्ता",
    head: ["ब्रास", "घनफूट", "घनमीटर"],
    rows: [0.5, 1, 2, 3, 5, 10],
  },
  product: {
    title: "हा हिशोब वजनकाट्यावरच होऊ द्या",
    body: "CrusherDesk मध्ये प्रत्येक मालासाठी टन प्रति ब्रास ठेवलेला असतो. गेटवर ग्रॉस वजन टाकताच नेट वजन आणि ब्रास लगेच मोजले जातात, आणि चलनावर छापले जातात.",
    link: "ट्रिप कशी होते ते पाहा",
  },
  faq: {
    title: "ब्रासबद्दलचे प्रश्न",
    items: [
      {
        q: "1 ब्रासमध्ये किती घनफूट असतात?",
        a: "100 घनफूट. महाराष्ट्रात वाळू, खडी आणि दगडासाठी ब्रास हे घनफळाचं एकक वापरलं जातं.",
      },
      {
        q: "1 ब्रासमध्ये किती घनमीटर असतात?",
        a: "सुमारे 2.83 घनमीटर.",
      },
      {
        q: "1 ब्रासमध्ये किती टन असतात?",
        a: "ते मालावर अवलंबून असतं. सुकी आणि ओली वाळू, 20 मिमी आणि 40 मिमी खडी, ग्रिट आणि डस्ट यांचं एवढ्याच घनफळाचं वजन वेगवेगळं असतं. माहीत असलेल्या ब्रासच्या काही गाड्या वजनकाट्यावर तोला आणि त्यांची सरासरी वापरा.",
      },
      {
        q: "टनाचे ब्रास कसे काढायचे?",
        a: "टनाला तुमच्या टन प्रति ब्रास आकड्याने भागा. 4.5 टन प्रति ब्रास धरलं तर 18 टन म्हणजे 4 ब्रास.",
      },
    ],
  },
  cta: {
    title: "गेटवर हाताने हिशोब करणं थांबवा",
    body: "तुमचा माल आणि त्याचे टन प्रति ब्रास आकडे घेऊन आम्ही डेमो तयार करतो, आणि तुमच्या गेटवरचा एक दिवस दाखवतो.",
    button: "WhatsApp वर डेमो बुक करा",
    message: "नमस्कार, माझा स्टोन क्रशर आहे. मला CrusherDesk चा डेमो पाहायचा आहे.",
  },
};

export const brass: Record<Lang, BrassCopy> = { en, mr };
