import { Injectable, inject } from '@angular/core';
import { Title } from '@angular/platform-browser';
import { RouterStateSnapshot, TitleStrategy } from '@angular/router';

/** Marca NEBULA: el título del documento es "NEBULA · Central de agentes" con el módulo antepuesto. */
export const JAN_TITLE = 'NEBULA · Central de agentes';

@Injectable({ providedIn: 'root' })
export class JanTitleStrategy extends TitleStrategy {
  private readonly title = inject(Title);

  override updateTitle(snapshot: RouterStateSnapshot): void {
    const module = this.buildTitle(snapshot);
    this.title.setTitle(module ? `${module} · ${JAN_TITLE}` : JAN_TITLE);
  }
}
