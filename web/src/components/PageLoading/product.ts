import type { ProductId } from '@globalpac-ti/ui';

/** Id do Remote-Console no registro do @globalpac-ti/ui (desde a 0.13.0). */
export const REMOTE_CONSOLE_PRODUCT: ProductId = 'remote_console';

/** Mesma chave usada pelo ThemeToggle e pelo app.tsx. */
const THEME_KEY = 'rustdesk_theme_settings';

/** O console guarda o tema em localStorage (navTheme "realDark" = escuro); padrão claro. */
export function storedThemeIsDark(): boolean {
  try {
    const stored = JSON.parse(localStorage.getItem(THEME_KEY) || 'null');
    return stored?.navTheme === 'realDark';
  } catch {
    return false;
  }
}
