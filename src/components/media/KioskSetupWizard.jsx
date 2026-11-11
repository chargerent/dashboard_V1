import {useEffect, useMemo, useRef, useState} from 'react';
import {ArrowLeftIcon, ArrowRightIcon, ArrowPathIcon, CheckIcon, ComputerDesktopIcon, CreditCardIcon, SignalIcon} from '@heroicons/react/24/outline';
import {callFunctionWithAuth} from '../../utils/callableRequest.js';
import {findSetupDevice, isStripeSetup, PAYMENT_TERMINALS, SETUP_MARKETS, setupSteps, setupDeviceChecks, setupPaymentProblem, setupStationId, setupStationLabel, setupStationProblem, setupTerminalLabel} from '../../utils/kioskAppSetup.js';
import './media-campaign-wizard.css';
import './kiosk-setup-wizard.css';

function Choice({selected, disabled, title, children, onClick, icon: Icon = ComputerDesktopIcon}) {
  return <button type="button" className={`kas-choice ${selected ? 'is-selected' : ''}`} aria-pressed={selected} disabled={disabled} onClick={onClick}>
    <Icon aria-hidden="true"/><span><strong>{title}</strong><small>{children}</small></span>{selected && <CheckIcon className="kas-choice-check" aria-hidden="true"/>}
  </button>;
}

export default function KioskSetupWizard({kiosks = [], devices = [], initialDevice = null, isAdmin = false, onRefresh, onClose, onStatus, request = callFunctionWithAuth}) {
  const [step, setStep] = useState(initialDevice ? setupSteps(initialDevice.setup).length - 1 : 0);
  const [setup, setSetup] = useState(initialDevice?.setup || {connectionMode: '', hardwareVendor: '', paymentTerminal: '', stripeMode: ''});
  const [market, setMarket] = useState(initialDevice?.market || 'US');
  const [stationCountry, setStationCountry] = useState('all');
  const [assignmentMode, setAssignmentMode] = useState('assigned');
  const [stationId, setStationId] = useState(initialDevice?.stationId || '');
  const [liveConfirmed, setLiveConfirmed] = useState(false);
  const [enrollment, setEnrollment] = useState(() => initialDevice ? {enrollmentId: initialDevice.enrollmentId, expiresAt: Date.now() + 15 * 60 * 1000} : null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [queued, setQueued] = useState(false);
  const [now, setNow] = useState(Date.now);
  const heading = useRef(null);
  const operation = useRef(false);
  const device = findSetupDevice(devices, enrollment);
  const steps = setupSteps(setup);
  const currentStep = steps[step];
  const occupied = useMemo(() => new Set(devices.flatMap(item => [item.stationId, item.assignmentTransition?.toStationId]).filter(Boolean)), [devices]);
  const stationKiosks = kiosks.filter(kiosk => setupStationId(kiosk)).sort((a, b) => setupStationId(a).localeCompare(setupStationId(b), 'en', {numeric: true}));
  const visibleKiosks = stationKiosks.filter(kiosk => stationCountry === 'all' || setupStationId(kiosk).startsWith(stationCountry));
  const selectedKiosk = stationKiosks.find(kiosk => setupStationId(kiosk) === stationId);
  const selectedStation = assignmentMode === 'assigned' ? stationId : '';
  const stationProblem = setupStationProblem(selectedKiosk, setup, market, occupied.has(stationId) && device?.stationId !== stationId);
  const stationAvailable = Boolean(selectedKiosk && !stationProblem);
  const paymentProblem = setupPaymentProblem(setup, market, isAdmin);
  const checks = setupDeviceChecks(device, setup, selectedStation, now, enrollment, market);
  const screenConfirmed = checks.slice(0, 3).every(check => check.ready);
  const complete = checks.every(check => check.ready) && !device?.assignmentTransition && !device?.assignmentTransitionOutcome && !device?.assignmentError;
  const expired = enrollment && Number(enrollment.expiresAt) <= now;
  const locked = Boolean(enrollment) || busy === 'enrollment';
  const direct = setup.connectionMode === 'direct';
  const accountReady = !isStripeSetup(setup) || (['test', 'live'].includes(setup.stripeMode) && (setup.stripeMode !== 'live' || liveConfirmed));
  const canContinue = {
    Connection: Boolean(setup.connectionMode),
    Machine: Boolean(setup.hardwareVendor) && !(setup.hardwareVendor === 'lita' && !direct),
    Station: assignmentMode === 'unassigned' || stationAvailable,
    Payment: Boolean(setup.paymentTerminal) && !paymentProblem,
    'Stripe account': accountReady && !paymentProblem,
    'Enroll app': screenConfirmed,
    'Check setup': complete,
  }[currentStep];

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  useEffect(() => { heading.current?.focus({preventScroll: true}); }, [currentStep]);
  useEffect(() => {
    if (!enrollment) return undefined;
    const warn = event => {event.preventDefault(); event.returnValue = '';};
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [enrollment]);

  const updateSetup = patch => {setSetup(previous => ({...previous, ...patch})); setLiveConfirmed(false); setError('');};
  const selectStation = id => {
    setStationId(id);
    const country = id.slice(0, 2);
    if (SETUP_MARKETS.some(item => item.code === country) && country !== market) {
      setMarket(country); updateSetup({paymentTerminal: '', stripeMode: ''});
    }
  };
  const filterCountry = country => {
    setStationCountry(country);
    if (country !== 'all' && !stationId.startsWith(country)) setStationId('');
  };
  const run = async (name, action) => {
    if (operation.current) return;
    operation.current = true;
    setBusy(name); setError('');
    try {await action();} catch (failure) {setError(failure.message || 'Setup could not be completed.');}
    finally {operation.current = false; setBusy('');}
  };
  const refresh = () => run('refresh', async () => {await onRefresh?.(false);});
  const createCode = () => run('enrollment', async () => {
    if (paymentProblem || !accountReady || !setup.paymentTerminal || (selectedStation && !stationAvailable)) throw Error('Review the station, terminal, and Stripe account choices before creating a code.');
    const result = await request('phoneControl_createEnrollment', {market, deviceKind: 'integrated_kiosk', stationId: selectedStation, setup});
    if (!result?.enrollmentId || !/^\d{6}$/.test(result.enrollmentCode || '') || !Number.isFinite(Number(result.expiresAt))) {
      throw Error('The server did not return a guided setup code. Update the enrollment backend before using this setup.');
    }
    setEnrollment(result); setQueued(false);
    onStatus?.({state: 'success', message: 'Setup code created. Enter it on the Android screen.'});
  });
  const configurePayment = () => run('payment', async () => {
    if (!device || !screenConfirmed || !selectedStation || paymentProblem || (setup.stripeMode === 'live' && isStripeSetup(setup) && !liveConfirmed)) return;
    const result = await request('phoneControl_assignDevice', {deviceId: device.id, stationId: selectedStation,
      terminalEnabled: isStripeSetup(setup), stripeMode: setup.stripeMode, setup});
    setQueued(true);
    onStatus?.({state: 'pending', message: result?.message || 'Settings sent. Waiting for the kiosk to confirm.'});
    await onRefresh?.(false);
  });
  const go = index => {setError(''); setStep(index);};
  const finish = () => {
    onStatus?.({state: complete ? 'success' : 'pending', message: complete ?
      selectedStation ? `${selectedStation} app setup confirmed.${isStripeSetup(setup) ? ' Complete a physical rental and return test before customer use.' : ' Payment setup can be completed later.'}` :
        'App prepared in unassigned inventory. Station and payment setup are still pending.' : device ? 'Setup closed with checks pending. Continue from the app card.' :
          enrollment && !expired ? 'Setup closed. The enrollment code remains valid until it expires.' : 'Setup closed. Start a new setup when ready.'});
    onClose?.();
  };

  return <section className="cmw-app kas-app" aria-label="Guided kiosk app setup" data-kiosk-setup-wizard="true">
    <header className="kas-header"><div><strong>Set up a kiosk app</strong><p>One step at a time, from hardware to payment confirmation.</p></div>
      <button type="button" onClick={finish} disabled={Boolean(busy)}>{enrollment ? 'Close setup' : 'Cancel setup'}</button></header>
    <nav className="cmw-progress kas-progress" style={{'--kas-step-count': steps.length}} aria-label="Kiosk setup progress">
      {steps.map((label, index) => <button type="button" key={label} disabled={index > step || Boolean(busy)} aria-current={index === step ? 'step' : undefined}
        className={`${index === step ? 'is-current' : ''} ${index < step ? 'is-complete' : ''}`} onClick={() => go(index)}>
        <span>{index < step ? <CheckIcon/> : index + 1}</span><small>{label}</small></button>)}
    </nav>
    <div className="kas-workspace">
      <div className="kas-form"><div className="cmw-step-body">
        <span className="cmw-kicker">STEP {step + 1} OF {steps.length}</span>
        <h3 ref={heading} tabIndex={-1}>{{Connection: 'How does the app control the station?', Machine: 'Which machine are you setting up?', Station: 'Choose the station', Payment: 'Choose the payment terminal', 'Stripe account': 'Choose the Stripe account', 'Enroll app': 'Connect the Android screen', 'Check setup': 'Confirm the setup'}[currentStep]}</h3>
        {currentStep === 'Connection' && <><p>Choose how this Android screen communicates with the charger modules.</p><div className="kas-choices">
          <Choice title="Direct connection to modules" selected={direct} disabled={locked} onClick={() => {updateSetup({connectionMode: 'direct'}); setStationId('');}}>The app runs on the station and controls its charger modules through a cable.</Choice>
          <Choice title="Remote control of a station" icon={SignalIcon} selected={setup.connectionMode === 'remote'} disabled={locked} onClick={() => {updateSetup({connectionMode: 'remote', hardwareVendor: ''}); setStationId('');}}>The station has its own module controller. This app communicates with it over the network.</Choice>
        </div></>}
        {currentStep === 'Machine' && <><p>Select the manufacturer of the charging machine.</p><div className="kas-choices">
          <Choice title="Besiter" selected={setup.hardwareVendor === 'besiter'} disabled={locked} onClick={() => {updateSetup({hardwareVendor: 'besiter'}); setStationId('');}}>Besiter charging station.</Choice>
          <Choice title="Lita" selected={setup.hardwareVendor === 'lita'} disabled={locked || !direct} onClick={() => {updateSetup({hardwareVendor: 'lita'}); setStationId('');}}>{direct ? 'Lita charging station.' : 'Lita currently requires a direct connection to its modules. Go back to change the connection.'}</Choice>
        </div></>}
        {currentStep === 'Station' && <><p>Choose an existing station, or prepare the app for assignment later.</p>
          <label className="cmw-field"><span>Station assignment</span><select aria-label="Station assignment" disabled={locked} value={assignmentMode} onChange={event => {setAssignmentMode(event.target.value); setStationId('');}}><option value="assigned">Assign to a station now</option><option value="unassigned">Prepare now, assign later</option></select></label>
          {assignmentMode === 'assigned' ? <><div className="kas-country-filters" role="group" aria-label="Filter stations by country">{['all', 'US', 'CA', 'FR'].map(country => <button type="button" key={country} className="kas-secondary" aria-pressed={stationCountry === country} disabled={locked} onClick={() => filterCountry(country)}>{country === 'all' ? 'All' : country}</button>)}</div>
            <label className="cmw-field"><span>Station</span><select aria-label="Setup station" disabled={locked} value={stationId} onChange={event => selectStation(event.target.value)}><option value="">Select a station</option>{visibleKiosks.map(kiosk => {
              const id = setupStationId(kiosk), problem = setupStationProblem(kiosk, setup, id.slice(0, 2), occupied.has(id) && device?.stationId !== id);
              return <option key={id} value={id}>{setupStationLabel(kiosk)}{problem ? ` · ${problem}` : ''}</option>;
            })}</select></label>
            <p className="kas-note" aria-live="polite">Showing {visibleKiosks.length} of {stationKiosks.length} stations{stationCountry === 'all' ? ' · All countries' : ` · ${stationCountry}`}. Select one to see any setup or assignment requirements.</p>
            {stationId && stationProblem && <p role="status" className="kas-notice">{stationProblem}</p>}
            {!visibleKiosks.length && <p className="kas-notice">{stationKiosks.length ? 'No stations in this country. Choose All to see every station.' : 'No stations were found. Register a station in Provisioning, or choose Prepare now, assign later.'}</p>}
          </> : <><label className="cmw-field"><span>Market</span><select aria-label="Setup market" disabled={locked} value={market} onChange={event => {setMarket(event.target.value); updateSetup({paymentTerminal: '', stripeMode: ''});}}>{SETUP_MARKETS.map(item => <option key={item.code} value={item.code}>{item.label}</option>)}</select></label><p className="kas-notice">The screen will join unassigned {market} inventory. Station and payment activation will remain pending.</p></>}
        </>}
        {currentStep === 'Payment' && <><p>Choose the reader used by this station. Stripe readers can be provisioned after the screen connects.</p><div className="kas-choices">
          {PAYMENT_TERMINALS.map(item => <Choice key={item.id} title={item.label} icon={CreditCardIcon} selected={setup.paymentTerminal === item.id} disabled={locked} onClick={() => updateSetup({paymentTerminal: item.id, stripeMode: isStripeSetup({paymentTerminal: item.id}) ? '' : 'test'})}>{item.detail}</Choice>)}
        </div>
          {paymentProblem && <p role="alert" className="kas-error">{paymentProblem}</p>}
          {setup.paymentTerminal === 'nayax' && <p className="kas-notice">Nayax is saved as the selected terminal. Its provisioning integration is still required, so this setup cannot confirm payments ready.</p>}
          {assignmentMode === 'unassigned' && <p className="kas-notice">Your payment choice will be saved with the app. Assign a station before activating its terminal.</p>}
        </>}
        {currentStep === 'Stripe account' && <><p>Choose which Stripe account environment this kiosk will use. The selection applies to both enrollment and payment terminal provisioning.</p>
          <div className="kas-choices" role="group" aria-label="Stripe account environment">
            <Choice title="Test Stripe account" icon={CreditCardIcon} selected={setup.stripeMode === 'test'} disabled={locked} onClick={() => updateSetup({stripeMode: 'test'})}>Use for setup checks and test transactions. No real cards are charged.</Choice>
            <Choice title="Live Stripe account" icon={CreditCardIcon} selected={setup.stripeMode === 'live'} disabled={locked || !isAdmin || market === 'CA'} onClick={() => updateSetup({stripeMode: 'live'})}>{market === 'CA' ? 'Live payments are not enabled for the Canadian Stripe account.' : !isAdmin ? 'An administrator must enable live payments.' : `Accept real customer payments through the ${market === 'US' ? 'US' : 'French'} Stripe account.`}</Choice>
          </div>
          {setup.stripeMode === 'live' && <label className="kas-confirm"><input type="checkbox" disabled={Boolean(busy)} checked={liveConfirmed} onChange={event => setLiveConfirmed(event.target.checked)}/>I understand that this station will use the {market === 'US' ? 'US' : 'French'} live Stripe account and real cards can be charged.</label>}
          {paymentProblem && <p role="alert" className="kas-error">{paymentProblem}</p>}
        </>}
        {currentStep === 'Enroll app' && <><p>Install the approved Chargerent kiosk app on this screen, connect it to the internet, then enter the code on its enrollment screen.</p>
          {!device && <button type="button" className="kas-primary" disabled={Boolean(busy) || (Boolean(enrollment) && !expired)} onClick={createCode}>{busy === 'enrollment' ? 'Creating code…' : enrollment ? 'Create a new code' : 'Create enrollment code'}</button>}
          {enrollment && !device && <div className={`kas-code ${expired ? 'is-expired' : ''}`}><span>{expired ? 'Code expired' : 'Enter this code on the kiosk'}</span><strong>{enrollment.enrollmentCode}</strong><small>{expired ? 'Create a new code to continue.' : `Expires in ${Math.max(0, Math.ceil((Number(enrollment.expiresAt) - now) / 60000))} min`}</small></div>}
          <div className="kas-notice" role="status">{device ? screenConfirmed ? 'The Android screen has connected and confirmed its assignment.' : 'Enrollment received. Waiting for the screen to report its saved assignment.' : 'Waiting for the Android screen. This page updates automatically.'}</div>
          {enrollment && <button type="button" className="kas-secondary" disabled={Boolean(busy)} onClick={refresh}><ArrowPathIcon/>{busy === 'refresh' ? 'Checking…' : 'Check connection'}</button>}
          <details className="kas-help"><summary>Seeing “already assigned to another station”?</summary><p>On the failing screen, find Agent ID under Device information. Compare it with the existing device before changing any assignment. New codes will not resolve a reused identity.</p></details>
        </>}
        {currentStep === 'Check setup' && <><p>{selectedStation ? 'Apply the selected payment settings, then wait for the app and reader to confirm.' : 'Confirm that the screen is connected to unassigned inventory.'}</p>
          {isStripeSetup(setup) && setup.stripeMode === 'live' && !liveConfirmed && <label className="kas-confirm"><input type="checkbox" checked={liveConfirmed} onChange={event => setLiveConfirmed(event.target.checked)}/>I understand that this station will use the {market === 'US' ? 'US' : 'French'} live Stripe account and real cards can be charged.</label>}
          {selectedStation && setup.paymentTerminal !== 'nayax' && !complete && <button type="button" className="kas-primary" onClick={configurePayment} disabled={Boolean(busy) || !screenConfirmed || Boolean(device?.assignmentTransition || device?.assignmentTransitionOutcome) || (queued && !device?.assignmentError) || (isStripeSetup(setup) && setup.stripeMode === 'live' && !liveConfirmed)}>{busy === 'payment' ? 'Sending settings…' : queued && !device?.assignmentError ? 'Waiting for kiosk confirmation…' : isStripeSetup(setup) ? `Provision ${setupTerminalLabel(setup.paymentTerminal)}` : 'Confirm payments disabled'}</button>}
          {device?.assignmentError && <p role="alert" className="kas-error">{device.assignmentError.message}</p>}
          <ul className="kas-checks" aria-label="Setup checks">{checks.map(check => <li key={check.label} className={check.ready ? 'is-ready' : ''}><span aria-hidden="true">{check.ready ? <CheckIcon/> : <ArrowPathIcon/>}</span><div><strong>{check.label}<em>{check.ready ? 'Confirmed' : 'Pending'}</em></strong><small>{check.detail}</small></div></li>)}</ul>
          <button type="button" className="kas-secondary" disabled={Boolean(busy)} onClick={refresh}><ArrowPathIcon/>Refresh checks</button>
          {selectedStation && isStripeSetup(setup) && <p className="kas-notice">Before customer use, complete a physical test rental and return. App and reader confirmation alone does not verify charger release.</p>}
          {!selectedStation && <p className="kas-notice">Preparation only: station assignment and payment terminal provisioning are still pending.</p>}
        </>}
        {locked && step < steps.indexOf('Enroll app') && <p className="kas-note">These choices are locked to the issued code. Close this setup to start a different one.</p>}
        {error && <p role="alert" className="kas-error">{error}</p>}
      </div>
      <footer className="kas-footer"><button type="button" className="kas-secondary" disabled={step === 0 || Boolean(busy)} onClick={() => go(step - 1)}><ArrowLeftIcon/>Back</button><span>{step + 1} / {steps.length}</span>
        <button type="button" className="kas-primary" disabled={!canContinue || Boolean(busy)} onClick={() => step === steps.length - 1 ? finish() : go(step + 1)}>{step === steps.length - 1 ? selectedStation ? 'Finish app setup' : 'Finish preparation' : 'Continue'}{step < steps.length - 1 && <ArrowRightIcon/>}</button></footer>
      </div>
      <aside className="kas-summary" aria-label="Setup summary"><span className="cmw-kicker">YOUR SETUP</span><div className="kas-screen"><ComputerDesktopIcon/><strong>{selectedStation || 'Android kiosk app'}</strong><small>{direct ? 'Direct module connection' : setup.connectionMode === 'remote' ? 'Remote station control' : 'Choose a connection'}</small></div>
        <dl><div><dt>Machine</dt><dd>{setup.hardwareVendor ? setup.hardwareVendor === 'lita' ? 'Lita' : 'Besiter' : 'Not selected'}</dd></div><div><dt>Market</dt><dd>{SETUP_MARKETS.find(item => item.code === market)?.label}</dd></div><div><dt>Station</dt><dd>{assignmentMode === 'unassigned' ? 'Assign later' : stationId || 'Not selected'}</dd></div><div><dt>Payment terminal</dt><dd>{setupTerminalLabel(setup.paymentTerminal)}</dd></div>{isStripeSetup(setup) && <div><dt>Stripe account</dt><dd>{setup.stripeMode === 'live' ? 'Live — real charges' : setup.stripeMode === 'test' ? 'Test — no real charge' : 'Not selected'}</dd></div>}</dl>
        <p>{step < steps.indexOf('Enroll app') ? 'Your choices are reviewed before an enrollment code is created.' : 'A check is confirmed only after the selected screen reports back.'}</p>
      </aside>
    </div>
  </section>;
}
