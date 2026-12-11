import { Component, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { PreferencesService } from './core/preferences.service';

@Component({
  selector: 'ph-root',
  imports: [RouterOutlet],
  template: '<router-outlet />',
})
export class App {
  // Aplica el tema JAN (data-jan-theme) desde el arranque, también en el inicio de sesión.
  private readonly prefs = inject(PreferencesService);
}
