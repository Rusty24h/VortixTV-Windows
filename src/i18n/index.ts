import languagesMeta from './languages.json';
import enDict from './locales/en.json';

export interface LanguageMeta {
  code: string;
  nativeName: string;
  englishName: string;
  rtl: boolean;
}

export const LANGUAGES: LanguageMeta[] = languagesMeta as LanguageMeta[];

const EN_STRINGS: Record<string, string> = enDict as Record<string, string>;
const localeCache = new Map<string, Record<string, string>>([['en', EN_STRINGS]]);

const localeModules = import.meta.glob('./locales/*.json') as Record<
  string,
  () => Promise<{ default: Record<string, string> }>
>;

export function getLanguageMeta(code: string): LanguageMeta {
  return LANGUAGES.find((l) => l.code === code) || LANGUAGES.find((l) => l.code === 'en')!;
}

export async function loadLocale(code: string): Promise<Record<string, string>> {
  const meta = getLanguageMeta(code);
  const cached = localeCache.get(meta.code);
  if (cached) return cached;

  const loader = localeModules[`./locales/${meta.code}.json`];
  if (!loader) return EN_STRINGS;
  try {
    const mod = await loader();
    const dict = mod.default || EN_STRINGS;
    localeCache.set(meta.code, dict);
    return dict;
  } catch {
    return EN_STRINGS;
  }
}

export function applyDocumentLanguage(code: string): void {
  const meta = getLanguageMeta(code);
  if (typeof document !== 'undefined') {
    document.documentElement.lang = meta.code;
    document.documentElement.dir = meta.rtl ? 'rtl' : 'ltr';
    document.body.classList.toggle('rtl-ui', meta.rtl);
  }
}

export function translate(
  code: string,
  key: string,
  fallback?: string,
  vars?: Record<string, string | number>
): string {
  const dict = localeCache.get(code) || EN_STRINGS;
  let template = dict[key] ?? EN_STRINGS[key] ?? fallback ?? key;
  if (vars) {
    for (const [k, v] of Object.entries(vars)) {
      template = template.replace(new RegExp(`\\{${k}\\}`, 'g'), String(v));
    }
  }
  return template;
}
