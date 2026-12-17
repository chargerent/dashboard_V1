// src/components/admin/ClientAdminCard.jsx

import { useState, useEffect } from 'react';
import { EnvelopeIcon } from '@heroicons/react/24/outline';
import MultiSwitch from '../utils/MultiSwitch';
import ReceiptLogoField from '../components/ReceiptLogoField.jsx';
import ClientLoginMfa from '../components/profiles/ClientLoginMfa.jsx';
import EventChargingAffiliate from '../components/profiles/EventChargingAffiliate.jsx';
import PartnerRevenueShares from '../components/profiles/PartnerRevenueShares.jsx';

const REVENUE_MODEL_OPTIONS = [
    { value: 'lease', label: 'Lease' },
    { value: 'purchase', label: 'Purchase' },
];

const PAYMENT_SCHEDULE_OPTIONS = [
    { value: 'monthly', label: 'Monthly' },
    { value: 'quarterly', label: 'Quarterly' },
    { value: 'yearly', label: 'Yearly' },
];

const PAYMENT_ADMIN_OPTIONS = [
    { value: 'arthur', label: 'Arthur', email: 'arthur@charge.rent' },
    { value: 'george', label: 'George', email: 'george@charge.rent' },
];

const getRole = (account) => {
    const username = String(account?.username || '').trim().toLowerCase();
    const role = String(account?.role || '').trim().toLowerCase();

    if (role) return role;
    if (username === 'chargerent') return 'admin';
    if (account?.partner) return 'partner';
    return 'user';
};

const normalizeRevenueModel = (value) => (
    String(value || '').trim().toLowerCase() === 'purchase' ? 'purchase' : 'lease'
);

const formatOptionLabel = (options, value, fallback = 'N/A') => (
    options.find((option) => option.value === value)?.label || fallback
);

const getPaymentAdminLabel = (value) => {
    const admin = PAYMENT_ADMIN_OPTIONS.find((option) => option.value === value);
    return admin ? `${admin.label} (${admin.email})` : 'N/A';
};

const formatSupportPhoneNumbers = (value) => (
    Array.isArray(value) ? value.join(', ') : String(value || '')
);

const getEffectiveAdminFeatures = (account, featuresList) => {
    const rawFeatures = account?.features || {};
    const username = String(account?.username || '').trim().toLowerCase();
    const base = Object.fromEntries((featuresList || []).map((key) => [key, key !== 'binding' && key !== 'testing']));

    return {
        ...base,
        ...rawFeatures,
        binding: username === 'chargerent' || rawFeatures.binding === true,
        testing: username === 'chargerent' || rawFeatures.testing === true,
    };
};

const ClientAdminCard = ({ client, allStationsData = [], onPermissionChange, featuresList, commandsList, t, isEditing, editedData, onEdit, onCancel, onSave, onDataChange, onDelete, currentUser, lockoutData, onUnlock, onSendLoginInvite, inviteBusy, workspaceStatusContent, receiptLogoFile, onReceiptLogoFileChange, saving = false, onLoginMfaUpdate, onAffiliateUpdate }) => {
    const [openSection, setOpenSection] = useState(null);
    const [receiptLogoChecking, setReceiptLogoChecking] = useState(false);

    useEffect(() => {
        setOpenSection(null); // Reset open sections when edit mode changes
        setReceiptLogoChecking(false);
    }, [isEditing]);

    if (!client || !currentUser) return null; // Prevent rendering if client or currentUser is undefined

    const showActiveToggle = String((isEditing ? editedData?.username : client.username) || '').toLowerCase() !== 'chargerent';
    const canManageActiveState = !!(currentUser?.isAdmin || currentUser?.role === 'admin' || currentUser?.username === 'chargerent');
    const lockoutDate = lockoutData?.lockedUntil ? new Date(lockoutData.lockedUntil) : null;
    const isLocked = !!(lockoutDate && !Number.isNaN(lockoutDate.getTime()) && lockoutDate > new Date());

    const toggleSection = (section) => {
        setOpenSection(prev => (prev === section ? null : section));
    };

    const handlePermissionToggle = (type, key, value) => {
        // Special handling for the top-level 'active' property
        if (key === 'active') {
            if (isEditing) {
                onDataChange('active', value); // Update top-level 'active' in editedData
            } else {
                onPermissionChange(client.uid, 'active', undefined, value); // Update top-level 'active' for client
            }
            return;
        }

        if (isEditing) {
            onDataChange(`${type}.${key}`, value);
        } else { // This else block is for view mode, where onPermissionChange is used
            onPermissionChange(client.uid, type, key, value); // Update nested properties like features.rentals
            if (type === 'commands' && key === 'details' && value === true) { // Ensure 'details' is enabled if a command is turned on
                onPermissionChange(client.uid, 'features', 'details', true);
            }
        }
    };

    const formatDateTime = (value) => {
        if (!value) return null;
        const parsed = new Date(value);
        if (Number.isNaN(parsed.getTime())) return null;
        return parsed.toLocaleString();
    };

    const SectionButton = ({ section, _isEditing }) => (
        <button 
            type="button"
            onClick={() => toggleSection(section)}
            className="w-full flex justify-between items-center p-3 font-semibold text-gray-700 hover:bg-gray-100 rounded-lg"
        >
            <span>{t(section)}</span>
            <svg className={`w-5 h-5 transition-transform ${openSection === section ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M19 9l-7 7-7-7"></path></svg>
        </button>
    );

    const formatPermissionLabel = (label) => {
        const translated = t(label);
        return translated === label ? label.replace(/_/g, ' ') : translated;
    };

    const PermissionToggle = ({ label, isChecked, onChange, disabled }) => (
        <div className={`flex items-center justify-between py-2 px-3 border-b border-gray-100 last:border-b-0 ${disabled ? 'opacity-50' : ''}`}>
            <span className="text-sm font-medium text-gray-700 capitalize">{formatPermissionLabel(label)}</span>
            <label className={`flex shrink-0 items-center ${disabled ? 'cursor-not-allowed' : 'cursor-pointer'}`}>
                <div className="relative">
                   <input type="checkbox" aria-label={formatPermissionLabel(label)} className="sr-only" checked={!!isChecked} onChange={e => !disabled && onChange(e.target.checked)} disabled={disabled} />
                   <div className={`block w-10 h-6 rounded-full transition ${isChecked ? (disabled ? 'bg-blue-300' : 'bg-blue-600') : 'bg-gray-300'}`}></div>
                   <div className={`dot absolute left-1 top-1 bg-white w-4 h-4 rounded-full transition-transform ${isChecked ? 'translate-x-4' : ''}`}></div>
                </div>
            </label>
        </div>
    );

    const renderEditForm = () => {
        if (!editedData) return null;
        const role = getRole(editedData);
        const isAdminRole = role === 'admin';
        const isPartnerRole = role === 'partner';
        const revenueModel = normalizeRevenueModel(editedData.revShareModel);
        const showClientPayoutFields = !isAdminRole && !isPartnerRole && revenueModel === 'purchase';
        const showPayoutFields = isPartnerRole || showClientPayoutFields;
        const allFeatures = isAdminRole
            ? getEffectiveAdminFeatures(editedData, featuresList)
            : { ...Object.fromEntries(featuresList.map(k => [k, k === 'location' || k === 'place'])), ...(editedData.features || {}) };
        const allCommands = isAdminRole
            ? Object.fromEntries(commandsList.map(k => [k, true]))
            : { ...Object.fromEntries(commandsList.map(k => [k, false])), ...(editedData.commands || {}) };

        return (
            <div className="p-4">
                <fieldset disabled={saving} className="min-w-0">
                    <div className="space-y-3">
                        <div>
                            <label className="block text-sm font-medium text-gray-700">Username</label>
                            <input type="text" value={editedData.username} onChange={(e) => onDataChange('username', e.target.value)} className="mt-1 block w-full border border-gray-300 rounded-md shadow-sm p-2" />
                        </div>
                        <div>
                            <label className="block text-sm font-medium text-gray-700">Client ID</label>
                            <input
                                type="text"
                                value={editedData.clientId || ''}
                                onChange={(e) => onDataChange('clientId', e.target.value)}
                                disabled={isAdminRole}
                                placeholder={isAdminRole ? 'Not required for admins' : ''}
                                className={`mt-1 block w-full border border-gray-300 rounded-md shadow-sm p-2 ${isAdminRole ? 'cursor-not-allowed bg-gray-100 text-gray-400' : ''}`}
                            />
                        </div>
                        <div>
                            <label className="block text-sm font-medium text-gray-700">Role</label>
                            <select
                                value={role}
                                onChange={(e) => {
                                    const nextRole = e.target.value;
                                    onDataChange('role', nextRole);
                                    onDataChange('partner', nextRole === 'partner');
                                    if (nextRole === 'admin') {
                                        onDataChange('revShareModel', 'lease');
                                    }
                                }}
                                className="mt-1 block w-full border border-gray-300 rounded-md shadow-sm p-2"
                            >
                                <option value="user">user</option>
                                <option value="partner">partner</option>
                                <option value="admin">admin</option>
                            </select>
                        </div>
                        {isPartnerRole && (
                            <div>
                                <label className="block text-sm font-medium text-gray-700">Subscribed support phone number(s)</label>
                                <input
                                    type="text"
                                    value={formatSupportPhoneNumbers(editedData.supportPhoneNumbers)}
                                    onChange={(e) => onDataChange('supportPhoneNumbers', e.target.value)}
                                    placeholder="+1 917 993 9355"
                                    className="mt-1 block w-full rounded-md border border-gray-300 p-2 font-mono shadow-sm"
                                />
                                <p className="mt-1 text-xs text-gray-500">Separate multiple numbers with commas. These lines control call routing and all Support app visibility.</p>
                            </div>
                        )}
                        <div>
                            <label className="block text-sm font-medium text-gray-700">Password (leave blank to keep unchanged)</label>
                            <input type="password" placeholder="Enter new password to change" value={editedData.password || ''} onChange={(e) => onDataChange('password', e.target.value)} className="mt-1 block w-full border border-gray-300 rounded-md shadow-sm p-2" minLength={12} />
                            <p className="mt-1 text-xs text-gray-500">Minimum 12 characters.</p>
                        </div>
                        <div>
                            <label className="block text-sm font-medium text-gray-700">Contact Name</label>
                            <input type="text" value={editedData.contact?.name || ''} onChange={(e) => onDataChange('contact.name', e.target.value)} className="mt-1 block w-full border border-gray-300 rounded-md shadow-sm p-2" />
                        </div>
                        <div>
                            <label className="block text-sm font-medium text-gray-700">Contact Email</label>
                            <input type="email" value={editedData.contact?.email || ''} onChange={(e) => onDataChange('contact.email', e.target.value)} className="mt-1 block w-full border border-gray-300 rounded-md shadow-sm p-2" />
                        </div>
                        <ReceiptLogoField value={editedData.receiptLogo} file={receiptLogoFile}
                            onFileChange={onReceiptLogoFileChange} onCheckingChange={setReceiptLogoChecking} disabled={saving}
                            onRemove={() => { onReceiptLogoFileChange(null); onDataChange('receiptLogo', null); }} />
                        {!isAdminRole && !isPartnerRole && (
                            <div>
                                <label className="block text-sm font-medium text-gray-700">Revenue Model</label>
                                <select
                                    value={revenueModel}
                                    onChange={(e) => onDataChange('revShareModel', e.target.value)}
                                    className="mt-1 block w-full border border-gray-300 rounded-md shadow-sm p-2"
                                >
                                    {REVENUE_MODEL_OPTIONS.map((option) => (
                                        <option key={option.value} value={option.value}>{option.label}</option>
                                    ))}
                                </select>
                            </div>
                        )}
                        {showPayoutFields && (
                            <div className="border-t pt-3">
                                <label className="block text-sm font-medium text-gray-700">{isPartnerRole ? 'Default revenue share (%)' : t('rev_share_percentage')}</label>
                                <input type="number" value={editedData.commission || ''} onChange={(e) => onDataChange('commission', e.target.value)} className="mt-1 block w-full border border-gray-300 rounded-md shadow-sm p-2" min="0" max="100" step="0.1" />
                                {isPartnerRole && <p className="mt-1 text-xs text-gray-500">Set location-specific percentages under Location revenue share in this partner&apos;s Admin record.</p>}
                            </div>
                        )}
                        {showPayoutFields && (
                            <div className="grid grid-cols-1 gap-3 border-t pt-3 sm:grid-cols-2">
                                <div>
                                    <label className="block text-sm font-medium text-gray-700">Payment Schedule</label>
                                    <select
                                        value={editedData.paymentSchedule || 'monthly'}
                                        onChange={(e) => onDataChange('paymentSchedule', e.target.value)}
                                        className="mt-1 block w-full border border-gray-300 rounded-md shadow-sm p-2"
                                    >
                                        {PAYMENT_SCHEDULE_OPTIONS.map((option) => (
                                            <option key={option.value} value={option.value}>{option.label}</option>
                                        ))}
                                    </select>
                                </div>
                                <div>
                                    <label className="block text-sm font-medium text-gray-700">Payment Admin</label>
                                    <select
                                        value={editedData.paymentAdmin || 'george'}
                                        onChange={(e) => onDataChange('paymentAdmin', e.target.value)}
                                        className="mt-1 block w-full border border-gray-300 rounded-md shadow-sm p-2"
                                    >
                                        {PAYMENT_ADMIN_OPTIONS.map((option) => (
                                            <option key={option.value} value={option.value}>{option.label} - {option.email}</option>
                                        ))}
                                    </select>
                                </div>
                            </div>
                        )}
                        {showActiveToggle && (
                            <PermissionToggle
                                label="Active"
                                isChecked={editedData.active}
                                onChange={(value) => handlePermissionToggle(null, 'active', value)}
                                disabled={!canManageActiveState} />
                        )}
                    </div>
                    <div className={`p-2 mt-4 ${isEditing ? 'border-t' : ''}`}>
                        <SectionButton section="features" isEditing={isEditing} />
                        {openSection === 'features' && (
                            <div className={`rounded-md p-2 mt-1 ${isAdminRole ? 'bg-gray-100 opacity-60' : 'bg-gray-50'}`}>
                                {isAdminRole && <p className="px-2 pb-2 text-xs italic text-gray-500">Admins have all features except binding and testing unless explicitly enabled.</p>}
                                <MultiSwitch
                                    label={t('default_language')}
                                    options={['EN', 'FR']}
                                    value={editedData.features?.defaultlanguage || 'en'}
                                    onChange={(value) => {
                                        if (isEditing && (!isAdminRole || editedData?.username === 'chargerent')) {
                                            onDataChange('features.defaultlanguage', value);
                                        }
                                    }}
                                />                                
                                {featuresList.map(key => (
                                    <PermissionToggle
                                        key={key} label={key} isChecked={allFeatures[key]}
                                        onChange={(value) => ((isAdminRole && (key === 'binding' || key === 'testing')) || !isAdminRole) && handlePermissionToggle('features', key, value)}
                                        disabled={isAdminRole && key !== 'binding' && key !== 'testing'}
                                    />
                                ))}
                            </div>
                        )}
                        <SectionButton section="commands" isEditing={isEditing} />
                        {openSection === 'commands' && (
                            <div className={`rounded-md p-2 mt-1 ${isAdminRole ? 'bg-gray-100 opacity-60' : 'bg-gray-50'}`}>
                                {isAdminRole && <p className="px-2 pb-2 text-xs italic text-gray-500">Admins have all commands enabled</p>}
                                {commandsList.map(key => (
                                    <PermissionToggle key={key} label={key} isChecked={allCommands[key]}
                                        onChange={(value) => !isAdminRole && handlePermissionToggle('commands', key, value)}
                                        disabled={isAdminRole} />
                                ))}
                            </div>
                        )}
                    </div>
                    <div className="flex justify-end gap-2 mt-4 p-4 border-t">
                        <button onClick={onCancel} disabled={saving || receiptLogoChecking} className="bg-gray-200 text-gray-800 font-semibold py-1 px-3 rounded-md hover:bg-gray-300 disabled:opacity-50">Cancel</button>
                        <button onClick={onSave} disabled={saving || receiptLogoChecking} className="bg-blue-600 text-white font-semibold py-1 px-3 rounded-md hover:bg-blue-700 disabled:opacity-50">{saving ? 'Saving…' : 'Save'}</button>
                    </div>
                </fieldset>
            </div>
        );
    };

    const renderViewMode = () => {
        const role = getRole(client);
        const isAdminRole = role === 'admin';
        const isPartnerRole = role === 'partner';
        const revenueModel = normalizeRevenueModel(client.revShareModel);
        const showClientPayoutFields = !isAdminRole && !isPartnerRole && revenueModel === 'purchase';
        const showPayoutFields = isPartnerRole || showClientPayoutFields;
        const allFeatures = isAdminRole
            ? getEffectiveAdminFeatures(client, featuresList)
            : { ...Object.fromEntries((featuresList || []).map(k => [k, k === 'location' || k === 'place'])), ...(client.features || {}) };
        const allCommands = isAdminRole
            ? Object.fromEntries((commandsList || []).map(k => [k, true]))
            : { ...Object.fromEntries((commandsList || []).map(k => [k, false])), ...(client.commands || {}) };
        const contact = client.contact || {};
        const canSendInvite = !!String(contact.email || '').trim() && !inviteBusy;
        const loginLogs = Array.isArray(lockoutData?.logs) ? [...lockoutData.logs].reverse() : [];

        return (
            <>
                {workspaceStatusContent && <div className="p-3">{workspaceStatusContent}</div>}
                <div className={`p-4 border-b ${isLocked ? 'border-red-200' : 'border-gray-200'}`}>
                    {isLocked && (
                        <div className="mb-2 flex items-center gap-1.5">
                            <span className="h-2 w-2 rounded-full bg-red-500 animate-pulse" />
                            <span className="text-xs font-semibold uppercase tracking-wide text-red-600">{t('account_locked')}</span>
                        </div>
                    )}
                    <div className="flex justify-between items-center">
                        <div className="flex items-center gap-2">
                            <h3 className="font-bold text-lg text-gray-800">{client.username}</h3>
                            {isPartnerRole && (
                                <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" className="w-5 h-5 text-blue-600">
                                    <path fillRule="evenodd" d="M8.603 3.799A4.49 4.49 0 0 1 12 2.25c1.357 0 2.573.6 3.397 1.549a4.49 4.49 0 0 1 3.498 1.307 4.491 4.491 0 0 1 1.307 3.497A4.49 4.49 0 0 1 21.75 12c0 1.357-.6 2.573-1.549 3.397a4.49 4.49 0 0 1-1.307 3.498 4.491 4.491 0 0 1-3.497 1.307A4.49 4.49 0 0 1 12 21.75a4.49 4.49 0 0 1-3.397-1.549 4.49 4.49 0 0 1-3.498-1.307 4.491 4.491 0 0 1-1.307-3.497A4.49 4.49 0 0 1 2.25 12c0-1.357.6-2.573 1.549-3.397a4.49 4.49 0 0 1 1.307-3.498 4.491 4.491 0 0 1 3.497-1.307Zm7.007 6.387a.75.75 0 1 0-1.22-.872l-3.236 4.53L9.53 12.22a.75.75 0 0 0-1.06 1.06l2.25 2.25a.75.75 0 0 0 1.14-.094l3.75-5.25Z" clipRule="evenodd" />
                                </svg>
                            )}
                            {isAdminRole && (
                                <span className="inline-flex items-center rounded-full border border-purple-300 bg-purple-100 px-2 py-0.5 text-xs font-semibold text-purple-700">
                                    Admin
                                </span>
                            )}
                        </div>                        <div className="flex items-center gap-2">
                            <button
                                onClick={onSendLoginInvite}
                                className="p-1.5 rounded-full text-gray-400 hover:bg-blue-100 hover:text-blue-700 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-gray-400"
                                title={contact.email ? (inviteBusy ? t('sending_login_credentials') : t('set_and_send_login_credentials')) : t('missing_contact_email')}
                                type="button"
                                disabled={!canSendInvite}
                            >
                                <EnvelopeIcon className="h-4 w-4" aria-hidden="true" />
                            </button>
                            <button onClick={() => onEdit(client.username)} className="p-1.5 rounded-full text-gray-400 hover:bg-gray-200 hover:text-gray-600" title={t('edit_client')}>
                                <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.5L14.732 3.732z" /></svg>
                            </button>
                            <button onClick={() => onDelete(client.username)} className="p-1.5 rounded-full text-gray-400 hover:bg-red-200 hover:text-red-600" title={t('delete_client_title')}>
                                <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" /></svg>
                            </button>
                        </div>
                    </div>
                    <p className="text-sm text-gray-500">{client.clientId}</p>
                    <div className="mt-3 pt-3 border-t border-gray-100 text-xs text-gray-600">
                        <p><strong>Contact:</strong> {contact.name || 'N/A'}</p>
                        <p><strong>Email:</strong> {contact.email || 'N/A'}</p>
                        {!isAdminRole && !isPartnerRole && (
                            <p><strong>Revenue Model:</strong> {formatOptionLabel(REVENUE_MODEL_OPTIONS, revenueModel)}</p>
                        )}
                        {isPartnerRole && (
                            <p><strong>Revenue Model:</strong> Purchase + Lease</p>
                        )}
                        {isPartnerRole && (
                            <p><strong>Support lines:</strong> {formatSupportPhoneNumbers(client.supportPhoneNumbers) || 'None assigned'}</p>
                        )}
                        {showPayoutFields && (
                            <>
                                <p><strong>{isPartnerRole ? 'Default revenue share:' : 'Rev Share:'}</strong> {Number(client.revShare ?? client.commission) > 0 ? `${client.revShare ?? client.commission}%` : 'Station %'}</p>
                                <p><strong>Payment Schedule:</strong> {formatOptionLabel(PAYMENT_SCHEDULE_OPTIONS, client.paymentSchedule || 'monthly')}</p>
                                <p><strong>Payment Admin:</strong> {getPaymentAdminLabel(client.paymentAdmin || 'george')}</p>
                            </>
                        )}
                    </div>
                </div>
                {showActiveToggle && (
                    <PermissionToggle
                        label="Active"
                        isChecked={client.active}
                        onChange={(value) => handlePermissionToggle(null, 'active', value)}
                        disabled={!canManageActiveState} />
                )}
                {canManageActiveState && showActiveToggle && client.uid !== currentUser.uid && (
                    <ClientLoginMfa client={client} onUpdate={onLoginMfaUpdate} />
                )}
                <div className="p-2">
                    {isPartnerRole && canManageActiveState && <PartnerRevenueShares key={client.uid} client={client} kiosks={allStationsData}
                        open={openSection === 'location_revenue_share'} onToggle={() => toggleSection('location_revenue_share')} />}
                    <SectionButton section="features" />
                    {openSection === 'features' && (
                        <div className={`rounded-md p-2 mt-1 ${isAdminRole ? 'bg-gray-100 opacity-60' : 'bg-gray-50'}`}>
                            {isAdminRole && <p className="px-2 pb-2 text-xs italic text-gray-500">Admins have all features except binding and testing unless explicitly enabled.</p>}
                            <MultiSwitch
                                label={t('default_language')}
                                options={['EN', 'FR']}
                                value={client.features?.defaultlanguage || 'en'}
                                onChange={(value) => !isAdminRole && onPermissionChange(client.uid, 'features', 'defaultlanguage', value)}
                            />
                            {featuresList.map(key => (
                                <PermissionToggle
                                    key={key} label={key} isChecked={allFeatures[key]}
                                    onChange={(value) => ((isAdminRole && (key === 'binding' || key === 'testing')) || !isAdminRole) && handlePermissionToggle('features', key, value)}
                                    disabled={isAdminRole && key !== 'binding' && key !== 'testing'}
                                />
                            ))}
                        </div>
                    )}
                    {isPartnerRole && <EventChargingAffiliate key={client.uid} client={client} canManage={canManageActiveState} onUpdate={onAffiliateUpdate}
                        open={openSection === 'eventcharging_affiliate'} onToggle={() => toggleSection('eventcharging_affiliate')} />}
                    <SectionButton section="commands" />
                    {openSection === 'commands' && (
                        <div className={`rounded-md p-2 mt-1 ${isAdminRole ? 'bg-gray-100 opacity-60' : 'bg-gray-50'}`}>
                            {isAdminRole && <p className="px-2 pb-2 text-xs italic text-gray-500">Admins have all commands enabled</p>}
                            {commandsList.map(key => (<PermissionToggle key={key} label={key} isChecked={allCommands[key]} onChange={(value) => !isAdminRole && handlePermissionToggle('commands', key, value)} disabled={isAdminRole} />))}
                        </div>
                    )}
                    <SectionButton section="login_history" />
                    {openSection === 'login_history' && (
                        <div className="bg-gray-50 rounded-md p-2 mt-1">
                            {isLocked && (
                                <div className="mb-2 flex items-center justify-between rounded-md border border-red-300 bg-red-100 px-3 py-2">
                                    <span className="text-xs font-semibold text-red-700">
                                        {t('locked_until')}: {formatDateTime(lockoutData?.lockedUntil) || '-'}
                                    </span>
                                    <button
                                        type="button"
                                        onClick={onUnlock}
                                        className="rounded-md bg-red-600 px-2 py-1 text-xs font-semibold text-white hover:bg-red-700"
                                    >
                                        {t('unlock_user')}
                                    </button>
                                </div>
                            )}
                            {loginLogs.length > 0 ? (
                                loginLogs.map((log, index) => (
                                    <div
                                        key={`${log.timestamp || 'log'}-${index}`}
                                        className={`flex items-start gap-2 border-b border-gray-100 px-2 py-1.5 last:border-b-0 ${log.success ? '' : 'bg-red-50'}`}
                                    >
                                        <span className={`mt-0.5 h-3 w-3 shrink-0 rounded-full ${log.success ? 'bg-green-500' : 'bg-red-500'}`} />
                                        <div className="min-w-0">
                                            <p className="text-xs text-gray-700">{log.note}</p>
                                            <p className="text-xs text-gray-400">
                                                {formatDateTime(log.timestamp) || '-'}
                                                {log.ip ? ` · ${log.ip}` : ''}
                                            </p>
                                        </div>
                                    </div>
                                ))
                            ) : (
                                <p className="px-2 py-2 text-xs text-gray-400">{t('no_login_history')}</p>
                            )}
                        </div>
                    )}
                </div>
            </>
        );
    };

    return (
        <div className={`rounded-lg shadow-md flex flex-col ${isLocked ? 'bg-red-50 ring-2 ring-red-300' : 'bg-white'}`}>
            {isEditing ? renderEditForm() : renderViewMode()}
        </div>
    );
};

export default ClientAdminCard;
