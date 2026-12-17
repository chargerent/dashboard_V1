from pathlib import Path
import zipfile,hashlib,shutil,json
root=Path(__file__).resolve().parents[1]
tmp=Path('/private/tmp/marko-cynvoe-commission-20261216')
onboarding=['admin_createRegionalPartnerInvite','partnerOnboarding_status','partnerOnboarding_submitProfile','partnerOnboarding_requestAgreementCode','partnerOnboarding_signAgreement','admin_reviewUsPartnerAgreement','admin_countersignUsPartnerAgreement','admin_resendUsPartnerExecutedAgreement','admin_activateRegionalPartner','partnerOnboarding_usPayoutLink','admin_resendUsPartnerInvite','admin_resendUsPartnerAccessEmail','partnerOnboarding_requestAccessEmail','admin_listRegionalPartnerInvites']
payouts=['payouts_generateMonthlyReports','payouts_httpGenerateMonthlyReports','payouts_scheduledMonthlyReports']
new=['users_syncPartnerCommissions','rentals_capturePartnerCommission','partnerCommission_summary']
manifest={}
for name in onboarding+payouts+['kiosks_syncAccessScope']+new:
 base=name if name not in new else ('kiosks_syncAccessScope' if name!='partnerCommission_summary' else 'payouts_generateMonthlyReports')
 z=zipfile.ZipFile(tmp/'live-source'/f'{base}.zip')
 stage=tmp/'function-stages'/name
 stage.mkdir(parents=True,exist_ok=True)
 for e in z.infolist():
  rel=Path(e.filename)
  if e.is_dir() or '..' in rel.parts or any(part.startswith('.env') or part=='node_modules' for part in rel.parts):continue
  if any(x in str(rel).lower() for x in ['credential','service-account','private-key']):continue
  target=stage/rel;target.parent.mkdir(parents=True,exist_ok=True);target.write_bytes(z.read(e))
 function=stage if (stage/'index.js').exists() else stage/'functions'
 common=['partnerCommissionPolicy.mjs']
 if name in onboarding: common+=['regionalPartnerOnboarding.js','usPartnerOnboarding.js','usPartnerAgreementFlow.js','usPartnerAgreementTemplate.js','usPartnerAgreementTerms.json']
 else:common+=['partnerCommissionAccounting.js','kioskAccessScope.js']
 index=(function/'index.js').read_text()
 if name in payouts:
  common+=['partnerCommissionReports.js']
  start=index.index('function getProfileMaps(users)');end=index.index('\nasync function saveAndNotifyPayoutReport(',start)
  index=index[:start]+'''const commissionReports = require('./partnerCommissionReports').createPartnerCommissionReports({db,functions,cents,normalizePayoutSchedule,shouldRunPayoutSchedule,getPayoutPeriod,getPayoutContactEmail,getPayoutContactName,isValidEmail,getPayoutAdminEmail,streamPayoutRentalsForPeriod});
const createPartnerLeaseReports = commissionReports.lease;
const createPurchaseApprovalReports = commissionReports.purchase;
'''+index[end:]
 if name in new:
  index+='''\nconst commissionAccounting = require('./partnerCommissionAccounting').createPartnerCommissionAccounting({db,admin,HttpsError:functions.https.HttpsError});
exports.users_syncPartnerCommissions = onDocumentWritten('users/{uid}',async event=>commissionAccounting.synchronizeUser(event.data.before.exists?event.data.before.data():null,event.data.after.exists?event.data.after.data():null));
exports.rentals_capturePartnerCommission = onDocumentWritten('rentals/{rentalId}',async event=>commissionAccounting.captureRental(event.params.rentalId));
exports.partnerCommission_summary = functions.runWith({timeoutSeconds:120,memory:'512MiB'}).https.onCall(async (data,context)=>commissionAccounting.summary(data,await getAuthorizedProfileFromContext(context)));
'''
 for file in common:shutil.copy2(root/'functions'/file,function/file)
 (function/'index.js').write_text(index)
 # Source archives use their original root. Preserve all untouched deployed modules.
 archive=tmp/'deploy-zips'/f'{name}.zip';archive.parent.mkdir(exist_ok=True)
 with zipfile.ZipFile(archive,'w',zipfile.ZIP_DEFLATED) as out:
  for file in stage.rglob('*'):
   if file.is_file() and not file.is_symlink():out.write(file,file.relative_to(stage))
 manifest[name]={'zip':str(archive),'base':base,'sha256':hashlib.sha256(archive.read_bytes()).hexdigest(),'functionDir':str(function)}
(tmp/'stage-manifest.json').write_text(json.dumps(manifest,indent=2))
print(f'Staged {len(manifest)} independently based function sources without unrelated local changes.')
