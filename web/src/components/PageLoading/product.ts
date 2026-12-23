import { isProductId, type ProductId } from '@globalpac-ti/ui';

/**
 * Id provisório do Remote-Console no registro do @globalpac-ti/ui.
 * Ainda não está registrado (0.12.0); o EDMAR · Coord vai registrar o logo.
 * Quando o registro existir com este id, a tela passa a usar a PageLoading do
 * pacote sozinha. Se o id registrado for outro, basta trocar esta constante.
 */
export const REMOTE_CONSOLE_PRODUCT = 'remote_console';

/** Id do produto se ele já estiver no registro do pacote; senão, null. */
export function registeredProduct(
  id: string = REMOTE_CONSOLE_PRODUCT,
): ProductId | null {
  return isProductId(id) ? id : null;
}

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
