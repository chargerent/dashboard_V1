/* eslint-env node */
const crypto = require('node:crypto');
const {HttpsError} = require('firebase-functions/v2/https');
const {authenticateDeviceRequest, encryptCommandSecret} = require('./phoneControl');
const {localHardware, localTopology, resolveLocalOffer} = require('./localStationBackend');
const YYZ = new Set(['CA8000','CA8001','CA8003','CA8004','CA8005','CA8006','CA8007','CA8008']);
const fail = (code, message) => {throw new HttpsError(code, message);};
const hash = s => crypto.createHash('sha256').update(s).digest('hex');
const millis = x => x?.toMillis?.() ?? Date.parse(x || '');
const busy = m => m?.pending === true || m?.uncertain === true ||
  ['pending','uncertain'].includes(m?.lastStaffCommand?.status);
function localStation(kiosk) {
  const h = kiosk.hardware || {}, vendor = h.vendor || 'besiter';
  const size = (kiosk.modules || []).reduce((n,m) => n + (m.slots?.length || 0),0);
  const slotsPerBoard = Number(h.slotsPerBoard || (vendor === 'lita' ? kiosk.modules?.[0]?.slots?.length : 4));
  const boardCount = Number(h.boardCount || size / slotsPerBoard);
  const hardware = {...h, vendor, checkoutExecution:'local',billingOwner:'local_station_v1',
    boardCount,slotsPerBoard,serialPort:h.serialPort || (vendor === 'lita' ? '/dev/ttyS1' : '/dev/ttySMT7')};
  delete hardware.localControllerMigration;
  const next = {...kiosk,hardware};
  localHardware(next);localTopology(next,{moduleId:kiosk.modules?.[0]?.id});
  return next;
}
function configurationIdentity(kiosk) {
  return hash(JSON.stringify({stationid:kiosk.stationid,client:kiosk.info?.client || kiosk.info?.clientId,
    country:kiosk.info?.country,pricing:kiosk.pricing,active:kiosk.active,enabled:kiosk.enabled,hardware:localStation(kiosk).hardware,
    modules:kiosk.modules?.map(m=>({id:m.id,slots:m.slots?.map(s=>s.position)}))}));
}
function createAutomaticLocalController({db,now=Date.now,authenticate=authenticateDeviceRequest,
  encrypt=encryptCommandSecret,canadaRequest}) {
  let canadianClient;
  canadaRequest ||= async data => {
    const url='https://pay.chargerent.ca/v1/dashboard/controller-enrollment';
    canadianClient ||= new (require('google-auth-library').GoogleAuth)().getIdTokenClient(url);
    const response=await (await canadianClient).request({url,method:'POST',data:{data},timeout:25000});
    if (!response.data?.result) fail('unavailable','Canadian controller setup is unavailable.');
    return response.data.result;
  };
  return async (data,req) => {
    const identity=await authenticate(req,{db});
    const requestId=data?.requestId,phase=data?.phase;
    if (!/^[a-f0-9-]{36}$/.test(requestId||'') || !['prepare','commit'].includes(phase))
      fail('invalid-argument','A controller migration identity and phase are required.');
    const device=identity.device,deviceId=identity.deviceId,stationId=device.stationId;
    const inventory=device.inventory||{},media=inventory.media||{},terminal=inventory.stripeTerminal||inventory.m2Terminal||{};
    if (device.deviceKind!=='integrated_kiosk'||device.packageName!=='com.chargerent.media.lab'||
      device.enrollmentState!=='enrolled'||device.disabled===true||device.enabled===false||device.pendingAssignment||
      inventory.assignmentTransitionPending===true||inventory.agentStationId!==stationId||
      (!Number.isSafeInteger(inventory.agentVersionCode)||inventory.agentVersionCode<179)||now()-millis(device.inventoryAt)>90000||
      !Number.isFinite(millis(device.inventoryAt))||millis(device.inventoryAt)>now()+10000||
      media.available!==true||media.checkoutBusy===true||busy(media.moduleControl))
      fail('failed-precondition','Wait for this enrolled kiosk to finish its payment or release and report its current state.');
    const assignment=(await db.collection('phoneKioskAssignments').doc(stationId).get()).data();
    if (assignment?.deviceId!==deviceId||assignment.pendingDeviceId||assignment.stationId!==stationId)
      fail('failed-precondition','The kiosk assignment is changing.');
    const found=await db.collection('kiosks').where('stationid','==',stationId).limit(2).get();
    if (found.docs.length!==1) fail('failed-precondition','Station identity is missing or duplicated.');
    const stationRef=found.docs[0].ref,kiosk=found.docs[0].data(),provisionId=stationRef.id;
    const moduleId=kiosk.modules?.[0]?.id;
    const key=inventory.commandEncryptionPublicKey;
    // The registered signing identity authenticates this request. The encryption
    // key comes from that device's fresh signed inventory, never another kiosk.
    if (typeof key!=='string'||!key||data.stationId!==stationId||!moduleId)
      fail('failed-precondition','The device controller identity is incomplete.');
    if (phase==='commit' && (data.legacyStopped!==true||media.moduleControl?.state!=='stopped'||
      media.moduleControl?.automaticRecovery===true)) fail('failed-precondition','Stop the previous controller before local activation.');
    if (YYZ.has(stationId)) {
      if (device.terminal?.enabled===true||terminal.configured===true||kiosk.info?.country!=='CA'||
        kiosk.hardware?.type!=='CK48'||kiosk.regionalBackend!=='canada')
        fail('failed-precondition','The Canadian QR controller does not match this device.');
      const result=await canadaRequest({stationId,provisionId,moduleId,deviceId,encryptionKey:key,
        migration:{requestId,phase,legacyStopped:data.legacyStopped===true}});
      if (result.stationId!==stationId||result.deviceId!==deviceId||result.provisionId!==provisionId||result.requestId!==requestId)
        fail('unavailable','Canadian controller response did not match this station.');
      return {...result,kind:'canada-qr'};
    }
    const proposed=localStation(kiosk),hardware=localHardware(proposed);
    const country=kiosk.info?.country || stationId.slice(0,2);
    if (!['US','CA','FR'].includes(country)) fail('failed-precondition','This station market needs a local checkout adapter.');
    const terminalId=device.terminal?.installationId;
    const existing=terminalId?(await db.collection('kioskInstallations').doc(terminalId).get()).data():null;
    const hasTerminal=device.terminal?.enabled===true;
    if (hasTerminal && (!existing||existing.active!==true||existing.deviceId!==deviceId||existing.stationId!==stationId||
      existing.provisionId!==provisionId||existing.moduleId!==moduleId||terminal.installationId!==terminalId||
      data.existingInstallationId!==terminalId)) fail('failed-precondition','The saved payment installation must match this kiosk.');
    const installation=hasTerminal?existing:{stationId,provisionId,moduleId,stripeMode:'live',stripeAccountCountry:country};
    // A missing reader never turns a paid/QR/RFID offer into a free rental.
    const offer=resolveLocalOffer(installation,proposed);
    if (!hasTerminal && (offer.paymentMode!=='offline'||proposed.pricing?.cardCheckout===true))
      fail('failed-precondition','This checkout method requires its payment or membership integration.');
    const jobRef=db.collection('localControllerMigrations').doc(hash(deviceId+':'+stationId));
    const context={stationId,provisionId,moduleId,deviceId,requestId,kind:hasTerminal?'terminal':'standalone',
      configurationIdentity:configurationIdentity(kiosk),encryptionKeyHash:hash(key)};
    const result=await db.runTransaction(async tx=>{
      const [freshJob,freshStation,freshDevice,freshAssignment]=await Promise.all([
        tx.get(jobRef),tx.get(stationRef),tx.get(identity.deviceRef),tx.get(db.collection('phoneKioskAssignments').doc(stationId))]);
      const live=freshStation.data(),job=freshJob.data(),current=freshDevice.data();
      if (current?.publicKey!==device.publicKey||current.stationId!==stationId||current.pendingAssignment||
        current.inventory?.commandEncryptionPublicKey!==key||current.inventory?.media?.checkoutBusy===true||
        busy(current.inventory?.media?.moduleControl)||JSON.stringify(current.terminal)!==JSON.stringify(device.terminal)||
        freshAssignment.data()?.deviceId!==deviceId||freshAssignment.data()?.pendingDeviceId||
        configurationIdentity(live)!==context.configurationIdentity)
        fail('aborted','Station configuration changed during controller setup.');
      if (job && (job.stationId!==stationId||job.provisionId!==provisionId||job.requestId!==requestId||
        job.encryptionKeyHash!==context.encryptionKeyHash||job.configurationIdentity!==context.configurationIdentity)) fail('failed-precondition','Resume the saved controller migration before starting another.');
      if (phase==='prepare') {
        if (job?.state==='local') return {...job.response,state:'local'};
        const reservations=await tx.get(db.collection('kioskTerminalReservations').where('stationId','==',stationId));
        const interactions=await tx.get(db.collection('kioskTerminalInteractions').where('stationId','==',stationId));
        const loans=await tx.get(db.collection('rentals').where('rentalStationid','==',stationId));
        if (loans.docs.some(d=>!d.data().returnTime && d.data().status==='rented' && d.data().billingOwner!=='local_station_v1'))
          fail('failed-precondition','Existing legacy rentals need their original return path verified before this controller can migrate.');
        if (interactions.docs.some(d=>d.data().outcome==='pending'))
          fail('failed-precondition','Resolve the existing payment or release before switching controllers.');
        if (reservations.docs.some(d=>d.data().outcome==='pending'&&millis(d.data().expiresAt)>now()))
          fail('failed-precondition','Wait for the existing rental reservation to finish.');
        tx.set(jobRef,{...context,state:'prepared',preparedAt:now()});
        tx.update(stationRef,{'hardware.localControllerMigration':{state:'prepared',deviceId,requestId}});
        return {...context,state:'prepared',hardware};
      }
      if (!job||data.legacyStopped!==true||media.moduleControl?.state!=='stopped'||
        media.moduleControl?.automaticRecovery===true) fail('failed-precondition','Stop the previous controller before local activation.');
      if (job.state==='local'&&job.response?.expiresAt>now()) return job.response;
      let response={...context,state:'local',hardware,expiresAt:now()+30*60000};
      let newInstallation;
      if (!hasTerminal) {
        const secret=crypto.randomBytes(32).toString('base64url'),id=hash(secret);
        newInstallation={id,secret};
        const configuration={stationId,provisionId,moduleId,deviceId,slotCount:hardware.boardCount*hardware.slotsPerBoard,
          currency:offer.currency,stripeMode:'live',stripeAccountCountry:country,
          hardwareVendor:hardware.vendor,checkoutExecution:'local',serialPort:hardware.serialPort,
          boardCount:hardware.boardCount,slotsPerBoard:hardware.slotsPerBoard};
        response.configuration=configuration;
        // Encrypt only the secret and its device binding; public configuration
        // travels in the authenticated response, as with native provisioning.
        response.encryptedCredentials=encrypt({stationId,deviceId,installationToken:secret,expiresAt:response.expiresAt},key);
      }
      // Finish reads before any write, including the previous native installation.
      const priorInstallation=hasTerminal?await tx.get(db.collection('kioskInstallations').doc(terminalId)):null;
      if (hasTerminal&&(!priorInstallation.exists||priorInstallation.data().active!==true||
        ['deviceId','stationId','provisionId','moduleId','stripeMode','stripeAccountCountry','stripeLocationId','stripeReaderType'].some(
          field=>priorInstallation.data()[field]!==existing[field]))) fail('aborted','Payment installation changed.');
      tx.update(stationRef,{'hardware.vendor':hardware.vendor,'hardware.checkoutExecution':'local',
        'hardware.billingOwner':'local_station_v1','hardware.boardCount':hardware.boardCount,
        'hardware.slotsPerBoard':hardware.slotsPerBoard,'hardware.serialPort':hardware.serialPort,
        'hardware.localControllerMigration':{state:'local',deviceId,requestId}});
      if (hasTerminal) tx.update(priorInstallation.ref,{checkoutExecution:'local',billingOwner:'local_station_v1',hardwareVendor:hardware.vendor,
        boardCount:hardware.boardCount,slotsPerBoard:hardware.slotsPerBoard,serialPort:hardware.serialPort,
        slotCount:hardware.boardCount*hardware.slotsPerBoard,slotNumbers:Array.from({length:hardware.boardCount*hardware.slotsPerBoard},(_,i)=>i+1)});
      else {
        if(job.installationId)tx.update(db.collection('kioskInstallations').doc(job.installationId),{active:false});
        tx.set(db.collection('kioskInstallations').doc(newInstallation.id),{...installation,id:newInstallation.id,
          deviceId,active:true,confirmationState:'confirmed',controllerOnly:true,checkoutExecution:'local',
          billingOwner:'local_station_v1',packageName:'com.chargerent.media.lab',
          hardwareVendor:hardware.vendor,boardCount:hardware.boardCount,slotsPerBoard:hardware.slotsPerBoard,
          slotCount:hardware.boardCount*hardware.slotsPerBoard,
          slotNumbers:Array.from({length:hardware.boardCount*hardware.slotsPerBoard},(_,i)=>i+1),
          currency:offer.currency,serialPort:hardware.serialPort,createdAt:now()});
        tx.update(identity.deviceRef,{localController:{installationId:newInstallation.id,stationId,provisionId,moduleId}});
      }
      tx.set(jobRef,{...job,state:'local',response,installationId:newInstallation?.id||terminalId,activatedAt:now()});
      return response;
    });
    return result;
  };
}
module.exports={createAutomaticLocalController,localStation,configurationIdentity};
