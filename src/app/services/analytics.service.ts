import { Injectable } from '@angular/core';
import { environment } from '../environments/environment';

declare global {
  interface Window {
    umami?: {
      track: (event: string, data?: Record<string, string | number | boolean>) => void;
    };
  }
}

/**
 * Loads Umami (cookieless, no consent needed: see the legal notice).
 *
 * Page views are tracked by Umami itself (auto-track): the landing page with its referrer, then every router
 * navigation, which Umami picks up from history.pushState. Calling umami.track('pageview', ...) instead would
 * record a custom event named "pageview", not a page view, and the landing page would never be counted.
 */
@Injectable({
  providedIn: 'root'
})
export class AnalyticsService {
  private scriptLoaded = false;

  constructor() {
    if (environment.umami.enabled) {
      this.loadUmamiScript();
    }
  }

  private loadUmamiScript(): void {
    if (this.scriptLoaded || typeof document === 'undefined') {
      return;
    }

    const script = document.createElement('script');
    script.async = true;
    script.defer = true;
    script.src = environment.umami.src;
    script.setAttribute('data-website-id', environment.umami.websiteId);
    script.setAttribute('data-do-not-track', 'true'); // Respecter Do Not Track
    script.setAttribute('data-domains', new URL(environment.hostname).hostname);

    document.head.appendChild(script);
    this.scriptLoaded = true;
  }

  /** Custom event (e.g. a sent contact form), shown under Events in Umami. Never pass personal data. */
  trackEvent(eventName: string, data?: Record<string, string | number | boolean>): void {
    if (!environment.umami.enabled || !this.scriptLoaded) {
      return;
    }

    window.umami?.track(eventName, data);
  }
}
