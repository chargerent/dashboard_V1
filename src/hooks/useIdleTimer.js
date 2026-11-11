import { useState, useEffect, useRef, useCallback } from 'react';
import { getDashboardSession, updateDashboardActivity } from '../utils/dashboardSession';

const NOOP = () => {};

export const useIdleTimer = ({
    onIdle = NOOP,
    onLogout = NOOP,
    idleTimeout = 600000,
    promptTimeout,
    warningTimeout,
    userId = '',
    enabled = true,
}) => {
    const resolvedPromptTimeout = Number(promptTimeout ?? warningTimeout ?? 60000);
    const safePromptTimeout = Number.isFinite(resolvedPromptTimeout) && resolvedPromptTimeout > 0
        ? resolvedPromptTimeout
        : 60000;
    const [showWarning, setShowWarning] = useState(false);
    const [countdown, setCountdown] = useState(Math.ceil(safePromptTimeout / 1000));
    const timer = useRef(null);
    const localActivity = useRef(0);
    const lastActivityReset = useRef(0);
    const warned = useRef(false);
    const expired = useRef(false);
    const onIdleRef = useRef(onIdle);
    const onLogoutRef = useRef(onLogout);

    useEffect(() => {
        onIdleRef.current = onIdle;
        onLogoutRef.current = onLogout;
    }, [onIdle, onLogout]);

    const syncDeadline = useCallback(function checkDeadline() {
        clearTimeout(timer.current);
        if (!enabled || expired.current) return;
        const now = Date.now();
        const lastActivityAt = userId ? getDashboardSession(userId)?.lastActivityAt : localActivity.current;
        const remaining = lastActivityAt == null || lastActivityAt > now
            ? 0 : lastActivityAt + idleTimeout + safePromptTimeout - now;
        if (remaining <= 0) {
            expired.current = true;
            setShowWarning(false);
            onLogoutRef.current();
            return;
        }
        const warning = remaining <= safePromptTimeout;
        setShowWarning(previous => previous === warning ? previous : warning);
        setCountdown(previous => {
            const next = Math.ceil(Math.min(remaining, safePromptTimeout) / 1000);
            return previous === next ? previous : next;
        });
        if (warning && !warned.current) onIdleRef.current();
        warned.current = warning;
        timer.current = setTimeout(checkDeadline, warning ? Math.min(1000, remaining) : remaining - safePromptTimeout);
    }, [enabled, userId, idleTimeout, safePromptTimeout]);

    const handleActivity = useCallback(() => {
        if (!enabled || expired.current) return;
        const now = Date.now();
        const lastActivityAt = userId ? getDashboardSession(userId)?.lastActivityAt : localActivity.current;
        // Returning to an expired tab must expire the session before accepting new activity.
        if (lastActivityAt == null || lastActivityAt > now ||
            now - lastActivityAt >= idleTimeout + safePromptTimeout) {
            syncDeadline();
            return;
        }
        if (!warned.current && now - lastActivityReset.current < 1000) return;
        lastActivityReset.current = now;
        if (userId) {
            if (!updateDashboardActivity(userId, now)) {
                syncDeadline();
                return;
            }
        } else {
            localActivity.current = now;
        }
        syncDeadline();
    }, [enabled, userId, idleTimeout, safePromptTimeout, syncDeadline]);

    useEffect(() => {
        clearTimeout(timer.current);
        warned.current = false;
        expired.current = false;
        lastActivityReset.current = 0;
        setShowWarning(false);
        setCountdown(Math.ceil(safePromptTimeout / 1000));
        if (!enabled) return;
        if (!userId) localActivity.current = Date.now();

        const activityEvents = ['mousemove', 'mousedown', 'keydown', 'scroll', 'touchstart'];
        const checkVisibility = () => {
            if (document.visibilityState === 'visible') syncDeadline();
        };
        activityEvents.forEach(event => window.addEventListener(event, handleActivity, {passive: true}));
        window.addEventListener('focus', syncDeadline);
        window.addEventListener('pageshow', syncDeadline);
        window.addEventListener('storage', syncDeadline);
        document.addEventListener('visibilitychange', checkVisibility);
        syncDeadline();

        return () => {
            activityEvents.forEach(event => window.removeEventListener(event, handleActivity));
            window.removeEventListener('focus', syncDeadline);
            window.removeEventListener('pageshow', syncDeadline);
            window.removeEventListener('storage', syncDeadline);
            document.removeEventListener('visibilitychange', checkVisibility);
            clearTimeout(timer.current);
        };
    }, [enabled, userId, safePromptTimeout, handleActivity, syncDeadline]);

    return {showWarning, handleStay: handleActivity, countdown};
};
