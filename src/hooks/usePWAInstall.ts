import { useCallback, useEffect, useState } from 'react';

export interface PWAInstallEventLike {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export function detectStandaloneDisplay(): boolean {
  if (typeof window === 'undefined') return false;
  const nav = window.navigator as Navigator & { standalone?: boolean };
  return (
    window.matchMedia?.('(display-mode: standalone)').matches === true ||
    nav.standalone === true
  );
}

export function detectIOSUserAgent(
  userAgent: string,
  platform = '',
  maxTouchPoints = 0,
): boolean {
  const isLegacyIOS = /iphone|ipad|ipod/i.test(userAgent);
  const isIPadOS = platform === 'MacIntel' && maxTouchPoints > 1;
  return isLegacyIOS || isIPadOS;
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] =
    useState<PWAInstallEventLike | null>(() =>
      typeof window !== 'undefined'
        ? (window.__clipcraftDeferredInstallPrompt ?? null)
        : null,
    );
  const [isInstalled, setIsInstalled] = useState<boolean>(() =>
    detectStandaloneDisplay(),
  );
  const [isIOS, setIsIOS] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return detectIOSUserAgent(
      window.navigator.userAgent,
      window.navigator.platform,
      window.navigator.maxTouchPoints,
    );
  });

  useEffect(() => {
    setIsInstalled(detectStandaloneDisplay());
    setIsIOS(
      detectIOSUserAgent(
        window.navigator.userAgent,
        window.navigator.platform,
        window.navigator.maxTouchPoints,
      ),
    );

    if (window.__clipcraftDeferredInstallPrompt) {
      setDeferredPrompt(window.__clipcraftDeferredInstallPrompt);
    }

    const mediaQuery = window.matchMedia?.('(display-mode: standalone)');
    const handleDisplayModeChange = (event: MediaQueryListEvent) => {
      if (event.matches) {
        setIsInstalled(true);
        setDeferredPrompt(null);
      }
    };

    const handleBeforeInstallPrompt = (event: Event) => {
      event.preventDefault();
      const promptEvent = event as unknown as PWAInstallEventLike;
      window.__clipcraftDeferredInstallPrompt =
        promptEvent as BeforeInstallPromptEvent;
      setDeferredPrompt(promptEvent);
    };

    const handleEarlyPromptReady = () => {
      if (window.__clipcraftDeferredInstallPrompt) {
        setDeferredPrompt(window.__clipcraftDeferredInstallPrompt);
      }
    };

    const handleAppInstalled = () => {
      window.__clipcraftDeferredInstallPrompt = null;
      setDeferredPrompt(null);
      setIsInstalled(true);
    };

    mediaQuery?.addEventListener?.('change', handleDisplayModeChange);
    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener(
      'clipcraft-install-prompt-ready',
      handleEarlyPromptReady,
    );
    window.addEventListener('appinstalled', handleAppInstalled);

    return () => {
      mediaQuery?.removeEventListener?.('change', handleDisplayModeChange);
      window.removeEventListener(
        'beforeinstallprompt',
        handleBeforeInstallPrompt,
      );
      window.removeEventListener(
        'clipcraft-install-prompt-ready',
        handleEarlyPromptReady,
      );
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, []);

  const install = useCallback(async (): Promise<boolean> => {
    if (!deferredPrompt) return false;
    try {
      await deferredPrompt.prompt();
      const { outcome } = await deferredPrompt.userChoice;
      if (outcome === 'accepted') {
        window.__clipcraftDeferredInstallPrompt = null;
        setDeferredPrompt(null);
        setIsInstalled(true);
        return true;
      }
    } catch {
      // User dismissed or browser blocked duplicate prompt
    }
    return false;
  }, [deferredPrompt]);

  return {
    isInstallable: Boolean(deferredPrompt),
    isInstalled,
    isIOS,
    canShowInstall: !isInstalled && (Boolean(deferredPrompt) || isIOS),
    install,
  };
}
