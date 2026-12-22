import { ApplicationConfig, LOCALE_ID, provideBrowserGlobalErrorListeners, provideZonelessChangeDetection } from '@angular/core';
import { DATE_PIPE_DEFAULT_OPTIONS, registerLocaleData } from '@angular/common';
import localeEsCo from '@angular/common/locales/es-CO';
import { TitleStrategy, provideRouter, withComponentInputBinding } from '@angular/router';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { authInterceptor } from './core/auth.interceptor';
import { routes } from './app.routes';
import { JanTitleStrategy } from './core/jan-title.strategy';

// Idioma del portal: español de Colombia. Con esto `date` (DatePipe) muestra meses y días en español en todo el portal.
registerLocaleData(localeEsCo, 'es-CO');

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    // Sin Zone.js: la deteccion de cambios se dispara por Signals y eventos.
    provideZonelessChangeDetection(),
    provideRouter(routes, withComponentInputBinding()),
    provideHttpClient(withInterceptors([authInterceptor])),
    { provide: TitleStrategy, useClass: JanTitleStrategy },
    { provide: LOCALE_ID, useValue: 'es-CO' },
    // Hora de Colombia (UTC-5, sin horario de verano) y formato por defecto dd/MM/yyyy HH:mm (24 h) para `| date` sin formato.
    { provide: DATE_PIPE_DEFAULT_OPTIONS, useValue: { timezone: '-0500', dateFormat: 'dd/MM/yyyy HH:mm' } },
  ],
};
