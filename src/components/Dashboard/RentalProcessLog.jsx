import {CheckCircleIcon, ChevronDownIcon, ClockIcon, ExclamationTriangleIcon, InformationCircleIcon} from '@heroicons/react/24/outline';
import {buildRentalProcessLog, countRentalLogErrors} from '../../utils/rentalProcessLog.js';

const SweepReturnIcon = ({ className = '' }) => (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M19 4 11.5 11.5" />
        <path d="m10 13.2 2.8 2.8" />
        <path d="M7.6 13.8c-1.8 1.7-2.9 3.7-3.4 6.2 2.5-.5 4.5-1.6 6.2-3.4" />
        <path d="m8.2 13.2 3.6 3.6" />
        <path d="M16.6 6.4 17.8 5.2" />
    </svg>
);

const logStatusStyles = {
    success: {
        icon: CheckCircleIcon,
        iconClass: 'text-green-600',
        rowClass: 'border-green-100 bg-green-50',
    },
    error: {
        icon: ExclamationTriangleIcon,
        iconClass: 'text-red-600',
        rowClass: 'border-red-100 bg-red-50',
    },
    warning: {
        icon: ExclamationTriangleIcon,
        iconClass: 'text-orange-600',
        rowClass: 'border-orange-100 bg-orange-50',
    },
    pending: {
        icon: ClockIcon,
        iconClass: 'text-blue-600',
        rowClass: 'border-blue-100 bg-blue-50',
    },
    info: {
        icon: InformationCircleIcon,
        iconClass: 'text-gray-500',
        rowClass: 'border-gray-100 bg-gray-50',
    },
    sweep: {
        icon: SweepReturnIcon,
        iconClass: 'text-emerald-600',
        rowClass: 'border-emerald-100 bg-emerald-50',
    },
};

const RentalProcessLog = ({ rental, t }) => {
    const entries = buildRentalProcessLog(rental, t);
    const errorCount = countRentalLogErrors(rental, entries);

    return (
        <details className="mt-4 border-t border-gray-100 pt-3">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-3 text-xs font-semibold text-gray-700 [&::-webkit-details-marker]:hidden">
                <span className="flex items-center gap-2">
                    <ClockIcon className="h-4 w-4 text-gray-500" />
                    {t('process_log')}
                    <span className="text-gray-400 font-normal">
                        {entries.length} {t(entries.length === 1 ? 'log_entry' : 'log_entries')}
                    </span>
                </span>
                <span className="flex items-center gap-2">
                    {errorCount > 0 && (
                        <span className="rounded-full bg-red-100 px-2 py-0.5 text-[10px] font-bold text-red-700">
                            {errorCount} {t(errorCount === 1 ? 'error' : 'errors')}
                        </span>
                    )}
                    <ChevronDownIcon className="h-4 w-4 text-gray-400" />
                </span>
            </summary>
            <div className="mt-3 space-y-2">
                {entries.map(entry => {
                    const styles = logStatusStyles[entry.status] || logStatusStyles.info;
                    const StatusIcon = styles.icon;
                    return (
                        <div key={entry.id} className={`rounded-md border px-3 py-2 ${styles.rowClass}`}>
                            <div className="flex items-start gap-2">
                                <StatusIcon className={`mt-0.5 h-4 w-4 flex-none ${styles.iconClass}`} />
                                <div className="min-w-0 flex-1">
                                    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                                        <p className="text-xs font-semibold text-gray-800">{entry.title}</p>
                                        <p className="text-[10px] font-medium text-gray-500">{entry.displayTime || t('log_time_not_recorded')}</p>
                                    </div>
                                    {entry.details.length > 0 && (
                                        <p className="mt-1 break-words text-[11px] leading-4 text-gray-600">
                                            {entry.details.join(' • ')}
                                        </p>
                                    )}
                                </div>
                            </div>
                        </div>
                    );
                })}
            </div>
        </details>
    );
};


export default RentalProcessLog;
