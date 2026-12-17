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
    ¶»§q«^