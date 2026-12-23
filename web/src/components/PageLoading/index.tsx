import { PageLoading as PackagePageLoading } from '@globalpac-ti/ui';
import React from 'react';
import './loading.css';
import { REMOTE_CONSOLE_PRODUCT, storedThemeIsDark } from './product';

/**
 * Tela de carregamento padrão do console: a PageLoading do @globalpac-ti/ui
 * 0.14.0 com remote_console (os dois ponteiros de brand/logo.svg).
 */
const PageLoading: React.FC = () => (
  <PackagePageLoading
    product={REMOTE_CONSOLE_PRODUCT}
    data-theme={storedThemeIsDark() ? 'dark' : 'light'}
  />
);

export default PageLoading;
