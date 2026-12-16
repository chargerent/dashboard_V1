from pathlib import Path
import hashlib,json,os,shutil
stage=Path('/home/george/dashboard-releases/marko-commissions-20261216-r2')
portal=Path('/var/www/portal')
manifest=json.loads((stage/'release-manifest.json').read_text())
hashfile=lambda p:hashlib.sha256(p.read_bytes()).hexdigest()
if hashfile(portal/'index.html') != manifest['originalIndexHash']:raise SystemExit('Live portal changed since the verified snapshot; installation stopped.')
for name,digest in manifest['hashes'].items():
 if hashfile(stage/'portal'/name)!=digest:raise SystemExit('Staged hash mismatch: '+name)
backup=Path('/home/george/dashboard-backups/marko-commissions-20261216-r2')
backup.mkdir(parents=True,exist_ok=False)
shutil.copy2(portal/'index.html',backup/'index.html')
shutil.copy2(stage/'release-manifest.json',backup/'release-manifest.json')
for source in (stage/'portal/assets').iterdir():
 target=portal/'assets'/source.name
 if target.exists() and hashfile(target)!=hashfile(source):raise SystemExit('Unexpected existing asset collision: '+source.name)
 if not target.exists():shutil.copy2(source,target)
# Switch the HTML only after every referenced asset is present.
shutil.copy2(stage/'portal/index.html',portal/'index.html.commission-next')
os.replace(portal/'index.html.commission-next',portal/'index.html')
if hashfile(portal/'index.html')!=manifest['hashes']['index.html']:raise SystemExit('Final portal verification failed.')
print(json.dumps({'installed':True,'release':manifest['tag'],'verifiedAssets':len(manifest['hashes'])-1,'backup':str(backup)}))
