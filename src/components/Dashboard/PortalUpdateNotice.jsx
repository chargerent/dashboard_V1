import {useEffect, useState} from 'react';

// Asset names change even when a hotfix reuses the displayed version number.
function portalEntry(doc) {
    return doc.querySelector('script[type="module"][src*="/assets/main-"]')?.getAttribute('src');
}

export default function PortalUpdateNotice() {
    const [available, setAvailable] = useState(false);
    useEffect(() => {
        const current = portalEntry(document);
        if (!current || available) return;
        const controller = new AbortController();
        const check = async () => {
            if (document.hidden) return;
            try {
                const response = await fetch(import.meta.env.BASE_URL + 'index.html', {
                    cache: 'no-store', signal: controller.signal,
                });
                if (!response.ok) return;
                const entry = portalEntry(new DOMParser().parseFromString(await response.text(), 'text/html'));
                if (entry && current !== entry) setAvailable(true);
            } catch { /* Retry when the tab returns or the next check runs. */ }
        };
        check();
        const timer = setInterval(check, 300_000);
        document.addEventListener('visibilitychange', check);
        return () => {
            clearInterval(timer);
            controller.abort();
            document.removeEventListener('visibilitychange', check);
        };
    }, [available]);
    return available && <div role="status" className="mb-4 rounded-lg bg-amber-50 p-3 text-amber-900">
        Dashboard update available. Save any edits before reloading.{' '}
        <button type="button" className="font-semibold underline" onClick={() => window.location.reload()}>Reload dashboard</button>
    </div>;
}
