import type { Lang, SectionId } from '../types/nexora';

export interface TranslationPack {
  brand: string;
  tagline: string;
  nav: Record<SectionId, string>;
  common: {
    send: string;
    stop: string;
    copy: string;
    copied: string;
    saveFile: string;
    saved: string;
    clear: string;
    delete: string;
    cancel: string;
    confirm: string;
    confirmDelete: string;
    saveCopy: string;
    duplicate: string;
    rename: string;
    download: string;
    upload: string;
    loading: string;
    offline: string;
    installApp: string;
    installIOS: string;
    iosGuideTitle: string;
    iosGuideSteps: string;
    close: string;
    signIn: string;
    signOut: string;
    register: string;
    guestMode: string;
    cloudSynced: string;
    localMode: string;
    quotaLabel: string;
    searchPlaceholder: string;
    newThread: string;
    clearChat: string;
    regenerate: string;
    downloadCompleteZip: string;
    noItems: string;
  };
  hub: {
    heading: string;
    subheading: string;
    quickPromptPlaceholder: string;
    launchChat: string;
    workspacesTitle: string;
    recentThreads: string;
    noThreadsYet: string;
  };
  descriptions: Record<SectionId, string>;
  unified: {
    greeting: string;
    subtitle: string;
    inputPlaceholder: string;
    historyTitle: string;
    listen: string;
    listening: string;
    attachImage: string;
    voiceTyping: string;
    accountSync: string;
  };
  legal: {
    privacy: string;
    terms: string;
    contact: string;
    highlightsTitle: string;
    highlights: Array<{ title: string; detail: string }>;
  };
}

export const TRANSLATIONS: Record<Lang, TranslationPack> = {
  en: {
    brand: 'NEXORA AI',
    tagline: 'Multilingual Intelligence Workspace',
    nav: {
      hub: 'Command Hub',
      chat: 'AI Chat',
      research: 'AI Research',
      coding: 'Coding Factory',
      builder: 'App Builder',
      website: 'Website Builder',
      documents: 'Document AI',
      writing: 'Writing & Translate',
      education: 'Education Tutor',
      business: 'Business Suite',
      notes: 'Notes & Tasks',
      voice: 'Voice Studio',
      image: 'Image Studio',
      video: 'Video Studio',
      files: 'File Manager',
      admin: 'Account & Admin',
    },
    common: {
      send: 'Send',
      stop: 'Stop',
      copy: 'Copy',
      copied: 'Copied',
      saveFile: 'Save to Files',
      saved: 'Saved',
      clear: 'Clear',
      delete: 'Delete',
      cancel: 'Cancel',
      confirm: 'Confirm',
      confirmDelete: 'Confirm Deletion',
      saveCopy: 'Save Copy',
      duplicate: 'Duplicate',
      rename: 'Rename',
      download: 'Download',
      upload: 'Upload',
      loading: 'Processing...',
      offline: 'Offline mode — cached workspace active',
      installApp: 'Install App',
      installIOS: 'Install on iOS',
      iosGuideTitle: 'Install NEXORA AI on iPhone / iPad',
      iosGuideSteps: 'Tap the Share button in Safari, then choose Add to Home Screen.',
      close: 'Close',
      signIn: 'Sign In',
      signOut: 'Sign Out',
      register: 'Create Account',
      guestMode: 'Guest',
      cloudSynced: 'SQLite Cloud Sync',
      localMode: 'Browser Storage',
      quotaLabel: 'Daily Requests',
      searchPlaceholder: 'Search...',
      newThread: 'New Chat',
      clearChat: 'Clear Chat',
      regenerate: 'Regenerate',
      downloadCompleteZip: 'Download Complete Source ZIP',
      noItems: 'Nothing saved here yet.',
    },
    hub: {
      heading: 'One unified AI studio across chat, code, media, and research.',
      subheading:
        'Switch seamlessly between English, Urdu, and Arabic with real streaming responses, local media editing, and SQLite account sync.',
      quickPromptPlaceholder: 'Ask anything, paste code, or start a research thread...',
      launchChat: 'Start Chat',
      workspacesTitle: 'Workspaces',
      recentThreads: 'Recent Conversations',
      noThreadsYet: 'Start a conversation to see your recent threads here.',
    },
    descriptions: {
      hub: 'Unified workspace launchpad and live usage overview',
      chat: 'Real-time SSE streaming chat with multimodal vision and voice',
      research: 'Web-grounded research briefings with Wikipedia backup citations',
      coding: 'Generate, debug, refactor, and review production code',
      builder: 'Multi-file HTML/TS/React app IDE with live preview, console, and AI debugger',
      website: 'Create responsive Urdu/English websites, landing pages, forms & dashboards with live preview',
      documents: 'Summarize text files or run Vision OCR on scanned documents',
      writing: 'Translate across English, Urdu, and Arabic or adjust tone',
      education: 'Step-by-step tutor explanations and interactive MCQ quizzes',
      business: 'Business strategy, SWOT analysis, proposals, and KPI planning',
      notes: 'Organize notes and extract actionable tasks with AI',
      voice: 'Neural text-to-speech WAV synthesis and audio transcription',
      image: 'Crop, resize, filters, chroma BG removal, undo/redo, OCR, and AI art',
      video: 'FFmpeg.wasm multi-clip editor, subtitles, audio extract/mix, and AI video',
      files: 'Manage saved outputs and export or import full JSON backups',
      admin: 'User authentication, rate limits, logs, and ZIP source export',
    },
    unified: {
      greeting: 'How can I help you today?',
      subtitle: 'Ask a question, or simply describe an app, website, image, or video right here.',
      inputPlaceholder: 'Message NEXORA AI...',
      historyTitle: 'Chat History',
      listen: 'Listen',
      listening: 'Speaking...',
      attachImage: 'Attach image',
      voiceTyping: 'Voice typing',
      accountSync: 'Account Sync',
    },
    legal: {
      privacy: 'Privacy Policy',
      terms: 'Terms of Use',
      contact: 'Contact',
      highlightsTitle: 'Platform Architecture & Safeguards',
      highlights: [
        {
          title: 'Server-Side AI Security',
          detail: 'API keys remain strictly on the server with role-based rate limits.',
        },
        {
          title: 'SQLite & Local Sync',
          detail: 'Work offline in browser storage or sign in for persistent SQLite sync.',
        },
        {
          title: 'Multilingual RTL & PWA',
          detail: 'Full English, Urdu (Nastaliq), and Arabic support, installable on mobile.',
        },
      ],
    },
  },
  ur: {
    brand: 'NEXORA AI',
    tagline: 'کثیر لسانی جدید AI ورک اسپیس',
    nav: {
      hub: 'کمانڈ ہب',
      chat: 'AI چیٹ',
      research: 'AI تحقیق',
      coding: 'کوڈنگ فیکٹری',
      builder: 'ایپ بلڈر',
      website: 'ویب سائٹ بلڈر',
      documents: 'دستاویز AI',
      writing: 'ترجمہ و تحریر',
      education: 'تعلیم و ٹیوٹر',
      business: 'بزنس اور حکمتِ عملی',
      notes: 'نوٹس اور ٹاسکس',
      voice: 'وائس اسٹوڈیو',
      image: 'امیج اسٹوڈیو',
      video: 'ویڈیو اسٹوڈیو',
      files: 'فائل مینیجر',
      admin: 'اکاؤنٹ اور ایڈمن',
    },
    common: {
      send: 'بھیجیں',
      stop: 'روکیں',
      copy: 'کاپی',
      copied: 'کاپی ہو گیا',
      saveFile: 'فائل محفوظ کریں',
      saved: 'محفوظ ہو گیا',
      clear: 'صاف کریں',
      delete: 'حذف کریں',
      cancel: 'منسوخ کریں',
      confirm: 'تصدیق کریں',
      confirmDelete: 'حذف کرنے کی تصدیق کریں',
      saveCopy: 'کاپی محفوظ کریں',
      duplicate: 'نقل بنائیں',
      rename: 'نام تبدیل کریں',
      download: 'ڈاؤن لوڈ',
      upload: 'اپ لوڈ',
      loading: 'تیار ہو رہا ہے...',
      offline: 'آف لائن موڈ — محفوظ کردہ ڈیٹا فعال ہے',
      installApp: 'ایپ انسٹال کریں',
      installIOS: 'آئی فون پر انسٹال',
      iosGuideTitle: 'آئی فون / آئی پیڈ پر NEXORA AI انسٹال کریں',
      iosGuideSteps: 'سفاری میں Share بٹن دبائیں اور Add to Home Screen منتخب کریں۔',
      close: 'بند کریں',
      signIn: 'سائن اِن',
      signOut: 'سائن آؤٹ',
      register: 'نیا اکاؤنٹ بنائیں',
      guestMode: 'مہمان',
      cloudSynced: 'SQLite کلاؤڈ سنک',
      localMode: 'مقامی براؤزر اسٹوریج',
      quotaLabel: 'یومیہ درخواستیں',
      searchPlaceholder: 'تلاش کریں...',
      newThread: 'نئی چیٹ',
      clearChat: 'چیٹ صاف کریں',
      regenerate: 'دوبارہ جواب بنائیں',
      downloadCompleteZip: 'مکمل سورس ZIP ڈاؤن لوڈ کریں',
      noItems: 'ابھی یہاں کوئی مواد محفوظ نہیں ہے۔',
    },
    hub: {
      heading: 'چیٹ، کوڈنگ، میڈیا اور تحقیق کا ایک مکمل AI پلیٹ فارم۔',
      subheading:
        'اردو، انگریزی اور عربی میں تیز اسٹریمنگ جوابات، تصویر و ویڈیو ایڈیٹنگ، آواز اور محفوظ SQLite اکاؤنٹ سنک کے ساتھ کام کریں۔',
      quickPromptPlaceholder: 'کوئی بھی سوال پوچھیں یا نیا کام شروع کریں...',
      launchChat: 'چیٹ شروع کریں',
      workspacesTitle: 'تمام ورک اسپیسز',
      recentThreads: 'حالیہ گفتگو',
      noThreadsYet: 'حالیہ گفتگو دیکھنے کے لیے نئی چیٹ شروع کریں۔',
    },
    descriptions: {
      hub: 'مرکزی ڈیش بورڈ اور فوری رسائی',
      chat: 'لائیو اسٹریمنگ چیٹ، تصویر کا تجزیہ اور آواز کی سہولت',
      research: 'ویب سرچ اور ویکیپیڈیا حوالہ جات کے ساتھ تحقیقی خلاصہ',
      coding: 'مکمل کوڈ تیار کریں، ایررز حل کریں اور کوڈ بہتر بنائیں',
      builder: 'لائیو پری ویو، کنسول، ملٹی فائل کوڈ ایڈیٹر اور AI ڈیبگر',
      website: 'اردو اور انگریزی میں رسپانسیو ویب سائٹس، لینڈنگ پیجز، فارمز اور ڈیش بورڈ بنائیں',
      documents: 'ٹیکسٹ فائلوں کا خلاصہ اور امیج OCR کے ذریعے متن نکالیں',
      writing: 'اردو، انگریزی اور عربی میں ترجمہ اور پیشہ ورانہ تحریر',
      education: 'اسباق کی آسان وضاحت اور خودکار کوئز ٹیسٹ',
      business: 'کاروباری منصوبہ بندی، SWOT تجزیہ، ای میلز اور KPI اسٹریٹجی',
      notes: 'نوٹس محفوظ کریں اور AI سے ٹاسکس کی فہرست بنائیں',
      voice: 'نیورل ٹیکسٹ ٹو اسپیچ WAV آڈیو اور آڈیو ٹرانسکرپشن',
      image: 'کراپ، فلٹرز، پسِ منظر ہٹانا، ان ڈو/ری ڈو، OCR اور AI امیج اسٹوڈیو',
      video: 'FFmpeg.wasm ویڈیو ایڈیٹر، سب ٹائٹلز، آڈیو مکس/ایکسٹریکٹ اور AI ویڈیو',
      files: 'محفوظ فائلیں دیکھیں اور مکمل JSON بیک اپ Export/Import کریں',
      admin: 'اکاؤنٹ لاگ اِن، یوزر رولز، سرور لاگز اور مکمل ZIP ڈاؤن لوڈ',
    },
    unified: {
      greeting: 'آج میں آپ کی کیا مدد کر سکتا ہوں؟',
      subtitle: 'یہیں کوئی بھی سوال پوچھیں، یا لکھ کر ایپ، ویب سائٹ، تصویر یا ویڈیو بنوائیں۔',
      inputPlaceholder: 'NEXORA AI کو پیغام لکھیں...',
      historyTitle: 'گفتگو کی فہرست',
      listen: 'سنیں',
      listening: 'بول رہا ہے...',
      attachImage: 'تصویر لگائیں',
      voiceTyping: 'وائس ٹائپنگ',
      accountSync: 'اکاؤنٹ سنک',
    },
    legal: {
      privacy: 'رازداری کی پالیسی',
      terms: 'شرائطِ استعمال',
      contact: 'رابطہ',
      highlightsTitle: 'پلیٹ فارم کی بنیادی خصوصیات اور تحفظ',
      highlights: [
        {
          title: 'سرور سائیڈ API تحفظ',
          detail: 'تمام AI خفیہ Keys صرف سرور پر محفوظ رہتی ہیں مع یوزر ریٹ لمٹس۔',
        },
        {
          title: 'SQLite اور مقامی اسٹوریج',
          detail: 'براؤزر میں فوری کام کریں یا سائن اِن کر کے SQLite کلاؤڈ سنک حاصل کریں۔',
        },
        {
          title: 'مکمل اردو RTL اور PWA',
          detail: 'انگریزی، اردو (نستعلیق) اور عربی کی سپورٹ اور موبائل انسٹال سہولت۔',
        },
      ],
    },
  },
  ar: {
    brand: 'NEXORA AI',
    tagline: 'منصة ذكاء اصطناعي متعددة اللغات',
    nav: {
      hub: 'مركز التحكم',
      chat: 'الدردشة الذكية',
      research: 'البحث العلمي',
      coding: 'مصنع البرمجة',
      builder: 'منشئ التطبيقات',
      website: 'منشئ المواقع',
      documents: 'ذكاء المستندات',
      writing: 'الترجمة والكتابة',
      education: 'المعلم الذكي',
      business: 'الأعمال والاستراتيجية',
      notes: 'الملاحظات والمهام',
      voice: 'استوديو الصوت',
      image: 'استوديو الصور',
      video: 'استوديو الفيديو',
      files: 'إدارة الملفات',
      admin: 'الحساب والإدارة',
    },
    common: {
      send: 'إرسال',
      stop: 'إيقاف',
      copy: 'نسخ',
      copied: 'تم النسخ',
      saveFile: 'حفظ كملف',
      saved: 'تم الحفظ',
      clear: 'مسح',
      delete: 'حذف',
      cancel: 'إلغاء',
      confirm: 'تأكيد',
      confirmDelete: 'تأكيد الحذف',
      saveCopy: 'حفظ نسخة',
      duplicate: 'تكرار',
      rename: 'إعادة التسمية',
      download: 'تنزيل',
      upload: 'رفع',
      loading: 'جارٍ التنفيذ...',
      offline: 'وضع عدم الاتصال — البيانات المحفوظة نشطة',
      installApp: 'تثبيت التطبيق',
      installIOS: 'التثبيت على iOS',
      iosGuideTitle: 'تثبيت NEXORA AI على iPhone / iPad',
      iosGuideSteps: 'اضغط على زر المشاركة في Safari ثم اختر إضافة إلى الشاشة الرئيسية.',
      close: 'إغلاق',
      signIn: 'تسجيل الدخول',
      signOut: 'تسجيل الخروج',
      register: 'إنشاء حساب',
      guestMode: 'زائر',
      cloudSynced: 'مزامنة SQLite السحابية',
      localMode: 'تخزين المتصفح',
      quotaLabel: 'الطلبات اليومية',
      searchPlaceholder: 'بحث...',
      newThread: 'محادثة جديدة',
      clearChat: 'مسح المحادثة',
      regenerate: 'إعادة التوليد',
      downloadCompleteZip: 'تنزيل الكود المصدري الكامل ZIP',
      noItems: 'لا توجد عناصر محفوظة بعد.',
    },
    hub: {
      heading: 'مساحة عمل موحدة للدردشة والبرمجة والوسائط والبحث.',
      subheading:
        'اعمل بسلاسة بالعربية والإنجليزية والأردية مع البث المباشر وتحرير الوسائط ومزامنة SQLite الآمنة.',
      quickPromptPlaceholder: 'اسأل أي شيء أو ابدأ مهمة جديدة...',
      launchChat: 'بدء الدردشة',
      workspacesTitle: 'أقسام المنصة',
      recentThreads: 'المحادثات الأخيرة',
      noThreadsYet: 'ابدأ محادثة لتظهر هنا.',
    },
    descriptions: {
      hub: 'لوحة القيادة الرئيسية والوصول السريع',
      chat: 'محادثة بث مباشر مع دعم الصور والصوت',
      research: 'ملخصات بحثية مدعومة بالويب ومراجع ويكيبيديا',
      coding: 'كتابة الأكواد وإصلاح الأخطاء ومراجعة البنية',
      builder: 'بيئة تطوير متعددة الملفات مع معاينة حية ووحدة تحكم ومصحح AI',
      website: 'إنشاء مواقع متجاوبة وصفحات هبوط ونماذج ولوحات تحكم بالعربية والأردية والإنجليزية',
      documents: 'تلخيص المستندات واستخراج النصوص من الصور OCR',
      writing: 'الترجمة بين العربية والإنجليزية والأردية وتحسين الأسلوب',
      education: 'شروحات تعليمية مبسطة واختبارات تفاعلية',
      business: 'استراتيجية الأعمال وتحليل SWOT والمقترحات ومؤشرات الأداء',
      notes: 'تنظيم الملاحظات واستخراج المهام بالذكاء الاصطناعي',
      voice: 'تحويل النص إلى صوت WAV وتفريغ الصوت إلى نص',
      image: 'القص والمرشحات وإزالة الخلفية والتراجع واستخراج النصوص والذكاء الاصطناعي',
      video: 'محرر FFmpeg.wasm والترجمة ومزج واستخراج الصوت وفيديو الذكاء الاصطناعي',
      files: 'إدارة الملفات المحفوظة وتصدير واستيراد النسخ الاحتياطية',
      admin: 'إدارة الحسابات والصلاحيات والسجلات وتصدير المشروع ZIP',
    },
    unified: {
      greeting: 'كيف يمكنني مساعدتك اليوم؟',
      subtitle: 'اسأل أي شيء، أو صف تطبيقًا أو موقعًا أو صورة أو فيديو لإنشائه هنا مباشرة.',
      inputPlaceholder: 'أرسل رسالة إلى NEXORA AI...',
      historyTitle: 'سجل المحادثات',
      listen: 'استماع',
      listening: 'جارٍ التحدث...',
      attachImage: 'إرفاق صورة',
      voiceTyping: 'الكتابة بالصوت',
      accountSync: 'مزامنة الحساب',
    },
    legal: {
      privacy: 'سياسة الخصوصية',
      terms: 'شروط الاستخدام',
      contact: 'التواصل',
      highlightsTitle: 'مزايا المنصة والحماية',
      highlights: [
        {
          title: 'حماية مفاتيح الخادم',
          detail: 'تبقى مفاتيح API على الخادم فقط مع حدود استخدام لكل دور.',
        },
        {
          title: 'مزامنة SQLite والمحلي',
          detail: 'اعمل محليًا في المتصفح أو سجّل الدخول للمزامنة عبر SQLite.',
        },
        {
          title: 'دعم العربية RTL و PWA',
          detail: 'واجهة كاملة بالعربية والإنجليزية والأردية مع تثبيت كتطبيق.',
        },
      ],
    },
  },
};
