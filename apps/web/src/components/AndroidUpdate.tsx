import { useQuery } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'framer-motion';
import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { isOlder, snooze, snoozed } from '../lib/androidUpdate';
import { useBackClose } from '../lib/backClose';
import { t } from '../lib/i18n';
import { appVersion, isAndroidApp } from '../lib/native';
import { Icon } from './Icon';

/** En la app de Android: si hay una versión más nueva publicada, ofrece descargarla o dejarlo para más tarde. */
export function AndroidUpdate() {
  const android = isAndroidApp();
  const have = appVersion();
  const { data } = useQuery({
    queryKey: ['android-version'], enabled: android, staleTime: 30 * 60_000, retry: false,
    queryFn: () => api<{ latest: string | null; url: string | null }>('/android-version'),
  });
  const latest = data?.latest ?? null;
  const url = data?.url ?? null;
  const outdated = android && !!latest && !!url && isOlder(have, latest);
  const [open, setOpen] = useState(false);
  // Se abre una sola vez por apertura de la app, salvo que se haya dejado para más tarde.
  useEffect(() => { if (outdated && latest && !snoozed(latest)) setOpen(true); }, [outdated, latest]);
  const later = () => { if (latest) snooze(latest); setOpen(false); };
  useBackClose(open, later);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && later();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  return (
    <AnimatePresence>
      {open && url && latest && (
        <>
          <motion.div className="scrim" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={later} />
          <motion.div
            className="sheet" role="alertdialog" aria-modal="true" aria-labelledby="apk-title" aria-describedby="apk-text"
            initial={{ y: '100%' }} animate={{ y: 0 }} exit={{ y: '100%' }} transition={{ type: 'spring', damping: 34, stiffness: 380 }}
          >
            <div className="grabber" />
            <h2 id="apk-title"><Icon name="phone" size={20} /> {t('Hay una versión nueva de la app de Android')}</h2>
            <p id="apk-text" className="muted">{t('Tienes la versión {current} y la última es la {latest}. Descárgala para tener las correcciones y novedades; se instala encima de la actual sin perder nada.', { current: have, latest })}</p>
            <a className="btn btn-primary btn-block" href={url} onClick={() => snooze(latest)} autoFocus><Icon name="download" size={18} />{t('Descargar')}</a>
            <button className="btn btn-ghost btn-block" onClick={later}>{t('Más tarde')}</button>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}
