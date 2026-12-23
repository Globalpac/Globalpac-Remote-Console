import { PageLoading as PackagePageLoading } from '@globalpac-ti/ui';
import React from 'react';
import './loading.css';
import {
  REMOTE_CONSOLE_PRODUCT,
  registeredProduct,
  storedThemeIsDark,
} from './product';

/**
 * Tela de carregamento padrão do console.
 * Com o produto no registro do pacote, é a PageLoading do @globalpac-ti/ui.
 * Enquanto não está, mesma tela (classes e fundo do pacote) com o logo do
 * próprio console (public/logo.svg). O pacote quebra com id desconhecido,
 * por isso a PageLoading só é chamada com um id registrado.
 */
const PageLoading: React.FC = () => {
  const theme = storedThemeIsDark() ? 'dark' : 'light';
  const product = registeredProduct();
  if (product) {
    return (
      <PackagePageLoading
        product={product}
        data-theme={theme}
        className="gp-console-loading"
      />
    );
  }
  return (
    <div
      role="status"
      aria-live="polite"
      className="gp-loader gp-page-loading"
      data-product={REMOTE_CONSOLE_PRODUCT}
      data-theme={theme}
    >
      <img
        className="gp-console-loading__logo"
        src={`${APP_PUBLIC_PATH}logo.svg`}
        alt=""
        aria-hidden
      />
      <span className="gp-loader__sr">Carregando</span>
    </div>
  );
};

export default PageLoading;
