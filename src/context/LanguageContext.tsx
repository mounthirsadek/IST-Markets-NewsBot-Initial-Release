import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import ar from '../i18n/ar';

interface LanguageState {
  lang: 'en' | 'ar';
  setLang: (l: 'en' | 'ar') => void;
}

export const useLanguageStore = create<LanguageState>()(
  persist(
    (set) => ({
      lang: 'en',
      setLang: (lang) => set({ lang }),
    }),
    { name: 'ui-language' }
  )
);

export function useLang() {
  const { lang, setLang } = useLanguageStore();
  const t = (key: string): string => lang === 'ar' ? (ar[key] ?? key) : key;
  const isRTL = lang === 'ar';
  return { lang, setLang, t, isRTL };
}
