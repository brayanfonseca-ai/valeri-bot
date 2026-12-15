import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { catchError, throwError } from 'rxjs';
import { getToken, notifyUnauthorized } from './session-token';

/**
 * Agrega "Authorization: Bearer" a TODA llamada HttpClient hacia la API y, ante un 401 fuera del
 * login, avisa a AuthService para cerrar la sesion y volver a /login.
 */
export const authInterceptor: HttpInterceptorFn = (req, next) => {
  if (!req.url.includes('/api/v1')) return next(req);
  const token = getToken();
  const conToken = token ? req.clone({ setHeaders: { Authorization: `Bearer ${token}` } }) : req;
  return next(conToken).pipe(
    catchError((err: unknown) => {
      if (err instanceof HttpErrorResponse && err.status === 401 && !req.url.endsWith('/auth/login')) notifyUnauthorized();
      return throwError(() => err);
    }),
  );
};
