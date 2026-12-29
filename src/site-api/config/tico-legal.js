'use strict';

// Synced portable legal contract. Activation requires a reviewed, published
// release with a new immutable version, not an environment/client override.
const RELEASE = Object.freeze({"status":"active","version":"1.0","effectiveAt":"2026-12-29T00:07:52.000Z","documentSetHash":"7c34b621053ca7d5abbbfdeb6a43f0437bd8532e439c851fb10fd91cd8618ed7"});
const PUBLIC_CONTACT = Object.freeze({email:'ticobot63@gmail.com',whatsappDigits:'556183270461'});
const DOCUMENTS = Object.freeze([
  ['terms','termos.html','acceptance'],
  ['privacy','privacidade.html','notice'],
  ['community','diretrizes.html','acceptance'],
  ['cookies','cookies.html','notice'],
  ['safety','seguranca.html','notice'],
  ['subscriptions','politica-assinaturas.html','commercial'],
].map(([id,href,kind])=>Object.freeze({id,href,kind})));
const contexts = new Set(['registration','account','checkout']);
function manifest(release=RELEASE) {
  return {status:release.status,version:release.version,effectiveAt:release.effectiveAt,documentSetHash:release.documentSetHash||null,documents:DOCUMENTS};
}
function validateAcceptance(payload,context,release=RELEASE,now=new Date()) {
  if(!contexts.has(context)) throw new TypeError('Invalid legal context');
  if(release.status!=='active') return {ok:true,receipt:null};
  if(typeof release.version!=='string'||!release.version||!(/^[a-f0-9]{64}$/).test(release.documentSetHash||'')||!release.effectiveAt||!Number.isFinite(Date.parse(release.effectiveAt))||Date.parse(release.effectiveAt)>now.getTime()) {
    return {ok:false,status:503,code:'LEGAL_RELEASE_UNAVAILABLE',error:'Os documentos vigentes ainda não estão disponíveis.'};
  }
  if(!payload||typeof payload!=='object'||Array.isArray(payload)||Object.keys(payload).some(k=>!['version','documentSetHash','termsAccepted','privacyAcknowledged','commercialAccepted'].includes(k))) {
    return {ok:false,status:428,code:'LEGAL_ACCEPTANCE_REQUIRED',error:'Leia e concorde com os termos e confirme a ciência das políticas.'};
  }
  if(payload.version!==release.version||payload.documentSetHash!==release.documentSetHash) return {ok:false,status:409,code:'LEGAL_VERSION_CHANGED',error:'Os documentos foram atualizados. Recarregue e leia a nova versão.'};
  if(payload.termsAccepted!==true||payload.privacyAcknowledged!==true||(context==='checkout'&&payload.commercialAccepted!==true)||(context!=='checkout'&&Object.hasOwn(payload,'commercialAccepted'))) {
    return {ok:false,status:428,code:'LEGAL_ACCEPTANCE_REQUIRED',error:'Confirme a leitura e o aceite dos documentos obrigatórios.'};
  }
  return {ok:true,receipt:{version:release.version,documentSetHash:release.documentSetHash,acceptedAt:now,context,
    acceptedDocuments:DOCUMENTS.filter(d=>d.kind==='acceptance'||(d.kind==='commercial'&&context==='checkout')).map(d=>d.id),
    acknowledgedDocuments:DOCUMENTS.filter(d=>d.kind==='notice').map(d=>d.id)}};
}
function receiptSchema(mongoose) {
  return new mongoose.Schema({
    version:{type:String,required:true,maxlength:64},
    documentSetHash:{type:String,required:true,match:/^[a-f0-9]{64}$/},
    acceptedAt:{type:Date,required:true},
    context:{type:String,enum:[...contexts],required:true},
    acceptedDocuments:{type:[String],required:true},
    acknowledgedDocuments:{type:[String],required:true},
  },{_id:false,strict:true});
}
function currentAccepted(receipts,release=RELEASE) {
  return release.status==='active'&&Array.isArray(receipts)&&receipts.some(r=>r.version===release.version&&r.documentSetHash===release.documentSetHash&&['registration','account'].includes(r.context));
}
function publicReceipt(r) {
  return {version:r.version,documentSetHash:r.documentSetHash,acceptedAt:r.acceptedAt,context:r.context,acceptedDocuments:r.acceptedDocuments,acknowledgedDocuments:r.acknowledgedDocuments};
}
function registerLegalRoutes(router,{Usuario,auth,release=RELEASE}) {
  router.get('/legal/documents',(_req,res)=>{res.set('Cache-Control','no-store');return res.json(manifest(release));});
  function ordinary(req,res,next){
    res.set('Cache-Control','private, no-store');
    if(!req.user?.idWhatsApp||req.user.tokenType!==undefined)return res.status(403).json({error:'Entre com sua conta para consultar ou registrar o aceite.'});
    return next();
  }
  function filter(req){const version=Number(req.user.tokenVersion||0);return {idWhatsApp:req.user.idWhatsApp,...(version===0?{$or:[{tokenVersion:0},{tokenVersion:{$exists:false}}]}:{tokenVersion:version}),username:{$type:'string',$ne:''},passwordHash:{$type:'string',$ne:''}};}
  router.get('/user/legal',auth,ordinary,async(req,res)=>{
    try{
      const account=await Usuario.findOne(filter(req)).select('legalAcceptances -_id').lean();
      if(!account)return res.status(403).json({error:'Conta indisponível. Entre novamente.'});
      const receipts=Array.isArray(account.legalAcceptances)?account.legalAcceptances:[];
      return res.json({manifest:manifest(release),accepted:currentAccepted(receipts,release),receipts:receipts.map(publicReceipt)});
    }catch{return res.status(503).json({error:'Não foi possível consultar o aceite.'});}
  });
  router.post('/user/legal',auth,ordinary,async(req,res)=>{
    const result=validateAcceptance(req.body,'account',release);
    if(!result.ok)return res.status(result.status).json({error:result.error,code:result.code});
    if(!result.receipt)return res.status(409).json({error:'Os documentos ainda estão em revisão.',code:'LEGAL_DRAFT'});
    try{
      const query=filter(req);
      const updated=await Usuario.findOneAndUpdate({...query,legalAcceptances:{$not:{$elemMatch:{version:release.version,documentSetHash:release.documentSetHash,context:{$in:['registration','account']}}}}},
        {$push:{legalAcceptances:result.receipt}},{new:true,runValidators:true}).select('legalAcceptances -_id').lean();
      const account=updated||await Usuario.findOne(query).select('legalAcceptances -_id').lean();
      if(!account||!currentAccepted(account.legalAcceptances,release))return res.status(403).json({error:'Conta indisponível. Entre novamente.'});
      return res.json({ok:true,accepted:true,receipt:publicReceipt(account.legalAcceptances.find(r=>r.version===release.version&&r.documentSetHash===release.documentSetHash&&['registration','account'].includes(r.context)))});
    }catch{return res.status(503).json({error:'Não foi possível registrar o aceite.'});}
  });
}
module.exports={RELEASE,PUBLIC_CONTACT,DOCUMENTS,manifest,validateAcceptance,receiptSchema,currentAccepted,publicReceipt,registerLegalRoutes};