const VERSION="20261211";
const MANIFEST_URL=`data/manifest.json?v=${VERSION}`;
const GEO_UF_URL=`data/ufs.geojson?v=${VERSION}`;
const GEO_MUN_URL=`data/municipios.geojson?v=${VERSION}`;
const POP_URL=`data/populacao_municipio_ano.csv?v=${VERSION}`;

const $=id=>document.getElementById(id);
const fmt=new Intl.NumberFormat("pt-BR");
const fmt1=new Intl.NumberFormat("pt-BR",{maximumFractionDigits:1});
const fmt2=new Intl.NumberFormat("pt-BR",{maximumFractionDigits:2});
const fmtSig=new Intl.NumberFormat("pt-BR",{maximumSignificantDigits:2});

// Taxas pequenas (ex.: 0,011) não devem virar "0".
function fmtRate(v){
  if(!Number.isFinite(v))return "—";
  if(v===0)return "0";
  return Math.abs(v)<10?fmtSig.format(v):fmt1.format(v);
}

let MANIFEST=[];
let DATA=[];
let GEO_UF=null;
let GEO_MUN=null;
let POP_MAP=new Map();
let POP_SERIES=new Map();
let POP_NAME_SERIES=new Map();
let POP_NAME_ONLY_SERIES=new Map();
let MAP_UF=null;
let MAP_MUN=null;
let LAYER_UF=null;
let LAYER_MUN=null;
let MAP_BREAKS={uf:null,mun:null};

const CACHE={};
let fetchController=null;
let geoMunLoaded=false;

let TABLE_PAGE=0;
const TABLE_PAGE_SIZE=50;
let TABLE_ALL_ROWS=[];

let refreshGen=0;
let geoMunPromise=null;

const REGIONS={
  "Norte":["AC","AP","AM","PA","RO","RR","TO"],
  "Nordeste":["AL","BA","CE","MA","PB","PE","PI","RN","SE"],
  "Centro-Oeste":["DF","GO","MT","MS"],
  "Sudeste":["ES","MG","RJ","SP"],
  "Sul":["PR","RS","SC"]
};

const UF_BY_PREFIX={
  "11":"RO","12":"AC","13":"AM","14":"RR","15":"PA","16":"AP","17":"TO",
  "21":"MA","22":"PI","23":"CE","24":"RN","25":"PB","26":"PE","27":"AL","28":"SE","29":"BA",
  "31":"MG","32":"ES","33":"RJ","35":"SP",
  "41":"PR","42":"SC","43":"RS",
  "50":"MS","51":"MT","52":"GO","53":"DF"
};

// Rampa sequencial de um só matiz (carmim), do mais claro ao mais escuro.
const MAP_COLORS=["#fbd7d6","#efa4a2","#db6b69","#b63135","#7a151f"];
const NO_DATA="#e9ecef";

// Paleta categórica, ordem fixa (validada para daltonismo, pares adjacentes).
// A cor segue a entidade, nunca a posição no ranking.
const SERIES_LIGHT=["#b32d32","#257de0","#f2a600","#00a887","#6a4ce2","#ee7fac"];
const SERIES_DARK=["#dc5d5b","#338ced","#d28e05","#00a888","#9887ef","#e24d8b"];

const UF_PLACE={
  AC:"no Acre",AL:"em Alagoas",AP:"no Amapá",AM:"no Amazonas",BA:"na Bahia",CE:"no Ceará",
  DF:"no Distrito Federal",ES:"no Espírito Santo",GO:"em Goiás",MA:"no Maranhão",MT:"em Mato Grosso",
  MS:"em Mato Grosso do Sul",MG:"em Minas Gerais",PA:"no Pará",PB:"na Paraíba",PR:"no Paraná",
  PE:"em Pernambuco",PI:"no Piauí",RJ:"no Rio de Janeiro",RN:"no Rio Grande do Norte",
  RS:"no Rio Grande do Sul",RO:"em Rondônia",RR:"em Roraima",SC:"em Santa Catarina",
  SP:"em São Paulo",SE:"em Sergipe",TO:"no Tocantins"
};

// ── Utilities ──

function debounce(fn,ms){
  let timer;
  return function(...args){
    clearTimeout(timer);
    timer=setTimeout(()=>fn.apply(this,args),ms);
  };
}

function showLoading(){
  const bar=$("loading-bar");
  bar.classList.remove("done");
  bar.classList.add("active");
}

function hideLoading(){
  const bar=$("loading-bar");
  bar.classList.remove("active");
  bar.classList.add("done");
  setTimeout(()=>bar.classList.remove("done"),600);
}

function toast(message,type="info",duration=4000){
  const container=$("toast-container");
  const el=document.createElement("div");
  el.className=`toast toast-${type}`;
  el.textContent=message;
  container.appendChild(el);
  setTimeout(()=>{
    el.classList.add("leaving");
    el.addEventListener("animationend",()=>el.remove());
  },duration);
}

// ── Dark mode ──

function initTheme(){
  const saved=localStorage.getItem("epibrasil-theme");
  if(saved){
    document.documentElement.setAttribute("data-theme",saved);
  }else if(window.matchMedia("(prefers-color-scheme: dark)").matches){
    document.documentElement.setAttribute("data-theme","dark");
  }
}

function toggleTheme(){
  const current=document.documentElement.getAttribute("data-theme");
  const next=current==="dark"?"light":"dark";
  document.documentElement.setAttribute("data-theme",next);
  localStorage.setItem("epibrasil-theme",next);
  if(DATA.length)refresh();
}

initTheme();

// ── URL state ──

function readURLState(){
  const params=new URLSearchParams(window.location.search);
  return {
    disease:params.get("doenca")||null,
    years:params.get("anos")?.split(",").map(Number).filter(Number.isFinite)||null,
    region:params.get("regiao")||null,
    uf:params.get("uf")||null,
    mun:params.get("municipio")||null,
    indicator:params.get("indicador")||null,
    mapClass:params.get("classificacao")||null
  };
}

function writeURLState(){
  const params=new URLSearchParams();

  const disease=$("disease")?.value;
  if(disease)params.set("doenca",disease);

  const years=selectedYears();
  if(years.length)params.set("anos",years.join(","));

  const region=$("region")?.value;
  if(region)params.set("regiao",region);

  const uf=$("uf")?.value;
  if(uf)params.set("uf",uf);

  const mun=$("mun")?.value?.trim();
  if(mun)params.set("municipio",mun);

  const indicator=$("indicator")?.value;
  if(indicator&&indicator!=="casos")params.set("indicador",indicator);

  const mapClass=$("map-class")?.value;
  if(mapClass&&mapClass!=="equal")params.set("classificacao",mapClass);

  const qs=params.toString();
  const url=qs?`${window.location.pathname}?${qs}`:window.location.pathname;
  history.replaceState(null,"",url);
}

// ── CSV parser ──

function parseCSV(text){
  const rows=[];
  let row=[];
  let cell="";
  let q=false;

  for(let i=0;i<text.length;i++){
    const c=text[i];
    const n=text[i+1];

    if(c==='"'&&q&&n==='"'){
      cell+='"';
      i++;
    }else if(c==='"'){
      q=!q;
    }else if(c===","&&!q){
      row.push(cell);
      cell="";
    }else if((c==="\n"||c==="\r")&&!q){
      if(c==="\r"&&n==="\n")i++;
      row.push(cell);
      if(row.some(v=>String(v).trim()!==""))rows.push(row);
      row=[];
      cell="";
    }else{
      cell+=c;
    }
  }

  if(cell||row.length){
    row.push(cell);
    rows.push(row);
  }

  const head=(rows.shift()||[]).map(x=>String(x).replace(/^﻿/,"").trim());
  return rows.map(r=>{
    const o={};
    head.forEach((h,i)=>o[h]=(r[i]??"").trim());
    return o;
  });
}

function num(x){
  if(x===undefined||x===null||x==="")return null;
  let s=String(x).trim();
  if(!s)return null;
  s=s.replace(/\s/g,"");

  if(s.includes(",")){
    s=s.replace(/\./g,"").replace(",",".");
  }else if(/^\d{1,3}(\.\d{3})+$/.test(s)){
    s=s.replace(/\./g,"");
  }

  const n=Number(s);
  return Number.isFinite(n)?n:null;
}

function normalizeText(s){
  return String(s||"")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g,"")
    .replace(/\s*-\s*[A-Z]{2}$/i,"")
    .replace(/[^a-zA-Z0-9]+/g," ")
    .trim()
    .toLowerCase();
}

// ── Population ──

function popKey(cod,ano){
  return String(cod).replace(/\D/g,"").padStart(6,"0").slice(0,6)+"|"+String(ano);
}

function popNameKey(municipio,uf){
  return normalizeText(municipio)+"|"+String(uf||"").toUpperCase();
}

function popNameOnlyKey(municipio){
  return normalizeText(municipio);
}

function ufFromCod(cod){
  cod=String(cod||"").replace(/\D/g,"").padStart(6,"0").slice(0,6);
  return UF_BY_PREFIX[cod.slice(0,2)]||"";
}

function addPopSerie(map,key,ano,pop){
  if(!key||!Number.isFinite(ano)||!Number.isFinite(pop)||pop<=0)return;
  if(!map.has(key))map.set(key,[]);
  map.get(key).push({ano,pop});
}

async function loadPopulation(){
  try{
    const res=await fetch(POP_URL);
    if(!res.ok){
      toast("Erro ao carregar dados de população","error");
      return;
    }

    const rows=parseCSV(await res.text());
    POP_MAP=new Map();
    POP_SERIES=new Map();
    POP_NAME_SERIES=new Map();
    POP_NAME_ONLY_SERIES=new Map();

    for(const r of rows){
      const rawCod=r.cod_mun6||r.cod_mun7||r.codigo_municipio||r.cod_municipio||r.CD_MUN||r.CD_GEOCMU||r.GEOCODIGO||r["Município (Código)"]||r["Municipio (Codigo)"]||r.D1C||"";
      const cod=String(rawCod||"").replace(/\D/g,"").padStart(6,"0").slice(0,6);
      const ano=Number(r.ano||r.Ano||r.ANO||r.year||r["Ano"]);
      const pop=num(r.populacao||r.População||r.Populacao||r.valor||r.Valor||r.V||r.value);

      if(!cod||!Number.isFinite(ano)||!Number.isFinite(pop)||pop<=0)continue;

      const municipioRaw=String(r.municipio_ibge||r.municipio||r.Município||r.Municipio||r["Município"]||r["Municipio"]||r.D1N||"").trim();
      const uf=String(r.uf||"").toUpperCase() ||
        (municipioRaw.match(/\s-\s([A-Z]{2})$/)?.[1] || "") ||
        ufFromCod(cod);
      const municipioLimpo=municipioRaw.replace(/\s-\s[A-Z]{2}$/," ").trim();

      POP_MAP.set(popKey(cod,ano),pop);
      addPopSerie(POP_SERIES,cod,ano,pop);

      if(municipioLimpo&&uf){
        addPopSerie(POP_NAME_SERIES,popNameKey(municipioLimpo,uf),ano,pop);
      }

      if(municipioLimpo){
        addPopSerie(POP_NAME_ONLY_SERIES,popNameOnlyKey(municipioLimpo),ano,pop);
      }
    }

    for(const serie of POP_SERIES.values())serie.sort((a,b)=>a.ano-b.ano);
    for(const serie of POP_NAME_SERIES.values())serie.sort((a,b)=>a.ano-b.ano);
    for(const serie of POP_NAME_ONLY_SERIES.values())serie.sort((a,b)=>a.ano-b.ano);
  }catch(e){
    toast("População não carregada: "+e.message,"warn");
  }
}

function estimatePopulationFromSerie(serie,ano){
  ano=Number(ano);
  if(!serie||serie.length===0||!Number.isFinite(ano))return {pop:null,estimated:false};

  const exact=serie.find(d=>d.ano===ano);
  if(exact&&Number.isFinite(exact.pop))return {pop:exact.pop,estimated:false};

  const before=serie.filter(d=>d.ano<ano).at(-1);
  const after=serie.find(d=>d.ano>ano);

  if(before&&after&&after.ano!==before.ano){
    const t=(ano-before.ano)/(after.ano-before.ano);
    return {pop:Math.round(before.pop+t*(after.pop-before.pop)),estimated:true};
  }

  if(before){
    const recent=serie.slice(-3);
    if(recent.length>=2){
      const first=recent[0];
      const last=recent[recent.length-1];

      if(first.pop>0&&last.pop>0&&last.ano!==first.ano){
        const taxa=Math.pow(last.pop/first.pop,1/(last.ano-first.ano))-1;
        const estimada=before.pop*Math.pow(1+taxa,ano-before.ano);

        if(Number.isFinite(estimada)&&estimada>0){
          return {pop:Math.round(estimada),estimated:true};
        }
      }
    }

    return {pop:before.pop,estimated:true};
  }

  if(after)return {pop:after.pop,estimated:true};

  return {pop:null,estimated:false};
}

function interpolatePopulation(cod,ano,municipio="",uf=""){
  cod=String(cod||"").replace(/\D/g,"").padStart(6,"0").slice(0,6);
  ano=Number(ano);

  if(!cod||!Number.isFinite(ano))return {pop:null,estimated:false};

  const exact=POP_MAP.get(popKey(cod,ano));
  if(Number.isFinite(exact))return {pop:exact,estimated:false};

  const byCode=estimatePopulationFromSerie(POP_SERIES.get(cod),ano);
  if(Number.isFinite(byCode.pop))return byCode;

  const byName=estimatePopulationFromSerie(POP_NAME_SERIES.get(popNameKey(municipio,uf)),ano);
  if(Number.isFinite(byName.pop))return byName;

  const byNameOnly=estimatePopulationFromSerie(POP_NAME_ONLY_SERIES.get(popNameOnlyKey(municipio)),ano);
  if(Number.isFinite(byNameOnly.pop))return byNameOnly;

  return {pop:null,estimated:false};
}

// ── Data normalization ──

function norm(r){
  const casos=num(r.casos)||0;
  const cod=String(r.cod_mun6||"").replace(/\D/g,"").padStart(6,"0").slice(0,6);
  const ano=Number(r.ano);
  const municipio=r.municipio||"";
  const uf=(r.uf||"").toUpperCase();

  let pop=num(r.populacao);
  let popEstimated=false;

  if(pop===null||!Number.isFinite(pop)||pop<=0){
    const estimated=interpolatePopulation(cod,ano,municipio,uf);
    pop=estimated.pop;
    popEstimated=estimated.estimated;
  }

  let inc=num(r.incidencia_100mil);
  if((inc===null||!Number.isFinite(inc))&&pop>0){
    inc=casos/pop*100000;
  }

  return{
    doenca:(r.doenca||"").toUpperCase(),
    doenca_nome:r.doenca_nome||r.doenca,
    cod_mun6:cod,
    municipio:municipio,
    uf:uf,
    ano:ano,
    casos:casos,
    populacao:pop,
    populacao_estimada:popEstimated,
    incidencia_100mil:inc
  };
}

function group(rows,keys){
  const m=new Map();

  for(const r of rows){
    const k=keys.map(x=>r[x]).join("|");

    if(!m.has(k)){
      const o={casos:0,populacao:0,_pop:0,_popEstimated:0,_muns:new Set(),_munsPos:new Set(),_munsPosComPop:new Set(),_ufsPos:new Set()};
      keys.forEach(x=>o[x]=r[x]);
      m.set(k,o);
    }

    const o=m.get(k);
    o.casos+=r.casos||0;

    const temPop=Number.isFinite(r.populacao)&&r.populacao>0;
    if(temPop){
      o.populacao+=r.populacao;
      o._pop++;
      if(r.populacao_estimada)o._popEstimated++;
    }

    if(r.cod_mun6)o._muns.add(r.cod_mun6);
    if(r.cod_mun6&&(r.casos||0)>0){
      o._munsPos.add(r.cod_mun6);
      if(temPop)o._munsPosComPop.add(r.cod_mun6);
    }
    if(r.uf&&(r.casos||0)>0)o._ufsPos.add(r.uf);
  }

  return[...m.values()].map(o=>{
    const pop=o._pop?o.populacao:null;
    const inc=pop?o.casos/pop*100000:null;
    const municipios=o._muns.size;
    const municipios_com_notificacao=o._munsPos.size;
    const ufs_com_notificacao=o._ufsPos.size;
    const populacao_estimada=o._popEstimated>0;
    const pop_cobertura=municipios_com_notificacao?o._munsPosComPop.size/municipios_com_notificacao*100:null;

    delete o._pop;
    delete o._popEstimated;
    delete o._muns;
    delete o._munsPos;
    delete o._munsPosComPop;
    delete o._ufsPos;

    return{...o,populacao:pop,incidencia_100mil:inc,municipios,municipios_com_notificacao,ufs_com_notificacao,populacao_estimada,pop_cobertura};
  });
}

// ── Filter helpers ──

function selectedYears(){
  return[...$("year").selectedOptions].map(o=>Number(o.value)).filter(Number.isFinite);
}

function setSelectedYears(years){
  const ys=new Set(years.map(Number));
  [...$("year").options].forEach(o=>{o.selected=ys.has(Number(o.value));});
}

function allAvailableYears(){
  return[...$("year").options].map(o=>Number(o.value)).filter(Number.isFinite);
}

function lepRegionOfUF(uf){
  uf=String(uf||"").toUpperCase();
  for(const [reg,ufs] of Object.entries(REGIONS)){
    if(ufs.includes(uf))return reg;
  }
  return "";
}

function yearsLabel(){
  const years=selectedYears().sort((a,b)=>a-b);
  if(years.length===0)return "Todos";
  if(years.length===1)return String(years[0]);
  const consecutive=years.every((y,i)=>i===0||y===years[i-1]+1);
  if(consecutive)return `${years[0]}–${years.at(-1)}`;
  return years.join(", ");
}

function diseaseLabel(){
  return $("disease")?.selectedOptions?.[0]?.textContent||"Doença selecionada";
}

function indicatorLabel(){
  const ind=$("indicator")?.value||"casos";
  return ind==="casos"?"Casos":"Incidência / 100 mil";
}

// ── Data loading with AbortController ──

async function loadDisease(code){
  if(CACHE[code]){
    DATA=CACHE[code];
    return true;
  }

  if(fetchController)fetchController.abort();
  fetchController=new AbortController();

  const item=MANIFEST.find(d=>d.codigo===code);
  if(!item){
    toast("Doença não encontrada no manifesto","error");
    throw new Error("Doença não encontrada");
  }

  showLoading();
  $("row-count").textContent="Carregando "+item.doenca+"…";

  try{
    const res=await fetch(item.arquivo+`?v=${VERSION}`,{signal:fetchController.signal});
    if(!res.ok){
      toast("Arquivo da doença não encontrado: "+item.arquivo,"error");
      throw new Error("Arquivo da doença não encontrado: "+item.arquivo);
    }

    DATA=parseCSV(await res.text()).map(norm).filter(r=>r.doenca&&r.cod_mun6&&Number.isFinite(r.ano));
    CACHE[code]=DATA;

    const totalLinhas=MANIFEST.reduce((a,b)=>a+(Number(b.linhas)||0),0);
    $("row-count").textContent=`Base: ${fmt.format(DATA.length)} registros município-ano desta doença, de ${fmt.format(totalLinhas)} no total. População disponível para ${fmt.format(POP_MAP.size)} pares município-ano.`;
    return true;
  }catch(e){
    if(e.name==="AbortError")return false;
    throw e;
  }finally{
    hideLoading();
  }
}

// ── Lazy GeoJSON municipal ──

async function ensureGeoMun(){
  if(GEO_MUN||geoMunLoaded)return;
  if(geoMunPromise)return geoMunPromise;

  $("map-mun-status").textContent="carregando GeoJSON municipal...";

  geoMunPromise=(async()=>{
    try{
      const res=await fetch(GEO_MUN_URL);
      if(res.ok){
        GEO_MUN=await res.json();
        geoMunLoaded=true;
        toast("Mapa municipal carregado","success",2000);
      }else{
        toast("GeoJSON municipal não encontrado","warn");
      }
    }catch(e){
      toast("Erro ao carregar mapa municipal: "+e.message,"error");
    }finally{
      geoMunPromise=null;
    }
  })();

  return geoMunPromise;
}

// ── Filter setup ──

function setupDiseaseSelect(){
  MANIFEST.sort((a,b)=>a.doenca.localeCompare(b.doenca,"pt-BR"));
  $("disease").innerHTML=MANIFEST.map(d=>`<option value="${escapeHtml(d.codigo)}">${escapeHtml(d.doenca)}</option>`).join("");
  populateCompareSelect();
}

function populateCompareSelect(){
  const el=$("compare");
  if(!el)return;
  const current=$("disease").value;
  el.innerHTML=MANIFEST.filter(d=>d.codigo!==current).map(d=>`<option value="${escapeHtml(d.codigo)}">${escapeHtml(d.doenca)}</option>`).join("");
  filterSelectOptions($("compare-search"),el);
}

function populateMunCompareSelect(){
  const el=$("compare-mun");
  if(!el)return;

  const prevSelected=new Set([...el.selectedOptions].map(o=>o.value));
  const seen=new Map();
  for(const r of DATA){
    if(r.cod_mun6&&!seen.has(r.cod_mun6))seen.set(r.cod_mun6,r);
  }

  const list=[...seen.values()].sort((a,b)=>a.municipio.localeCompare(b.municipio,"pt-BR"));
  el.innerHTML=list.map(r=>`<option value="${escapeHtml(r.cod_mun6)}" ${prevSelected.has(r.cod_mun6)?"selected":""}>${escapeHtml(r.municipio)} (${escapeHtml(r.uf)})</option>`).join("");
  filterSelectOptions($("compare-mun-search"),el);
}

function populateUFCompareSelect(){
  const el=$("compare-uf");
  if(!el)return;

  const prevSelected=new Set([...el.selectedOptions].map(o=>o.value));
  const ufs=[...new Set(DATA.map(r=>r.uf).filter(Boolean))].sort((a,b)=>a.localeCompare(b,"pt-BR"));

  el.innerHTML=ufs.map(u=>`<option value="${escapeHtml(u)}" ${prevSelected.has(u)?"selected":""}>${escapeHtml(u)}</option>`).join("");
  filterSelectOptions($("compare-uf-search"),el);
}

// ── Multi-select search filter ──

function filterSelectOptions(input,select){
  if(!input||!select)return;
  const q=normalizeText(input.value);
  [...select.options].forEach(o=>{
    o.hidden=!(!q||normalizeText(o.textContent).includes(q));
  });
}

function wireCompareSearch(inputId,selectId){
  const input=$(inputId);
  const select=$(selectId);
  if(!input||!select)return;
  input.addEventListener("input",()=>filterSelectOptions(input,select));
}

function setupFilters(){
  const oldYears=selectedYears();
  const oldUf=$("uf").value;

  populateMunCompareSelect();
  populateUFCompareSelect();

  const years=[...new Set(DATA.map(r=>r.ano))].sort((a,b)=>a-b);
  const totalMuns=new Set(DATA.map(r=>r.cod_mun6)).size;
  const yearCoverage=new Map();
  for(const y of years){
    const munsInYear=new Set(DATA.filter(r=>r.ano===y&&(r.casos||0)>0).map(r=>r.cod_mun6)).size;
    yearCoverage.set(y,totalMuns>0?munsInYear/totalMuns:1);
  }
  $("year").innerHTML=years.map(y=>{
    const cov=yearCoverage.get(y)||0;
    const badge=cov<0.8?` (${Math.round(cov*100)}% dos municípios)`:"";
    return `<option value="${y}" ${cov<0.8?'class="low-coverage"':''}>${y}${badge}</option>`;
  }).join("");

  const validOld=oldYears.filter(y=>years.includes(y));
  if(validOld.length>0)setSelectedYears(validOld);
  else if(years.length)setSelectedYears([years.at(-1)]);

  const region=$("region").value;
  const ufsDisponiveis=[...new Set(DATA.map(r=>r.uf).filter(Boolean))].sort();
  const ufsFiltradas=region?ufsDisponiveis.filter(uf=>lepRegionOfUF(uf)===region):ufsDisponiveis;
  const ufs=["",...ufsFiltradas];

  $("uf").innerHTML=ufs.map(u=>`<option value="${escapeHtml(u)}">${escapeHtml(u)||"Brasil"}</option>`).join("");
  if(ufs.includes(oldUf))$("uf").value=oldUf;
  else $("uf").value="";

  updateMuns();
}

function updateMuns(){
  const region=$("region").value;
  const uf=$("uf").value;
  const years=selectedYears();

  const muns=[...new Set(DATA.filter(r=>
    (years.length===0||years.includes(r.ano))&&
    (!region||lepRegionOfUF(r.uf)===region)&&
    (!uf||r.uf===uf)
  ).map(r=>r.municipio).filter(Boolean))].sort((a,b)=>a.localeCompare(b,"pt-BR"));

  $("mun-list").innerHTML=muns.map(m=>`<option value="${escapeHtml(m)}"></option>`).join("");
}

function filtered(ignoreYear=false){
  const years=selectedYears();
  const region=$("region").value;
  const uf=$("uf").value;
  const mun=$("mun").value.trim();

  return DATA.filter(r=>
    (ignoreYear||years.length===0||years.includes(r.ano))&&
    (!region||lepRegionOfUF(r.uf)===region)&&
    (!uf||r.uf===uf)&&
    (!mun||r.municipio===mun)
  );
}

function rowsForSelectedYearsNoGeoFilters(){
  const years=selectedYears();
  const region=$("region").value;

  return DATA.filter(r=>
    (years.length===0||years.includes(r.ano))&&
    (!region||lepRegionOfUF(r.uf)===region)
  );
}

// ── Map helpers ──

function getMunCode(f){
  const p=f.properties||{};
  const raw=p.cod_mun6||p.CD_MUN||p.CD_GEOCMU||p.GEOCODIGO||p.id||f.id||"";
  return String(raw).replace(/\D/g,"").padStart(7,"0").slice(0,6);
}

function getUFCode(f){
  const p=f.properties||{};
  return String(p.UF_05||p.uf||p.UF||p.sigla||p.SIGLA_UF||"").toUpperCase();
}

function makeBreaks(values,method){
  const vals=values.map(Number).filter(v=>Number.isFinite(v)&&v>0).sort((a,b)=>a-b);
  if(vals.length===0)return null;

  const max=vals.at(-1);
  const min=vals[0];

  if(method==="quantile"){
    const q=p=>vals[Math.min(vals.length-1,Math.max(0,Math.floor((vals.length-1)*p)))];
    return [q(.2),q(.4),q(.6),q(.8),max];
  }

  if(method==="log"){
    const logMin=Math.log10(Math.max(min,1e-9));
    const logMax=Math.log10(Math.max(max,1e-9));
    const out=[];
    for(let i=1;i<=5;i++)out.push(Math.pow(10,logMin+(logMax-logMin)*i/5));
    return out;
  }

  return [max*.2,max*.4,max*.6,max*.8,max];
}

function colorFromBreaks(v,breaks){
  v=Number(v);
  if(!Number.isFinite(v)||v<=0||!breaks)return NO_DATA;
  if(v<=breaks[0])return MAP_COLORS[0];
  if(v<=breaks[1])return MAP_COLORS[1];
  if(v<=breaks[2])return MAP_COLORS[2];
  if(v<=breaks[3])return MAP_COLORS[3];
  return MAP_COLORS[4];
}

function prepareMapBreaks(ufRows,munRows){
  const ind=$("indicator").value;
  const method=$("map-class").value;

  const ufValues=ufRows.filter(r=>r.uf).map(r=>Number(r[ind]||0));
  const munValues=munRows.map(r=>Number(r[ind]||0));

  MAP_BREAKS={
    uf:{breaks:makeBreaks(ufValues,method)},
    mun:{breaks:makeBreaks(munValues,method)}
  };
}

function colorForMap(v,kind){
  const breaks=MAP_BREAKS[kind]?.breaks;
  return colorFromBreaks(v,breaks);
}

function legendHTML(title,breaksObj){
  const method=$("map-class")?.selectedOptions?.[0]?.textContent||"Intervalos iguais";
  const ind=$("indicator")?.value==="casos"?"Casos no período":"Incidência por 100 mil hab.";
  const fmtB=$("indicator")?.value==="casos"?fmt:{format:fmtRate};

  if(!breaksObj||!breaksObj.breaks){
    return `
      <strong>${ind}</strong>
      <div class="legend-row"><span class="legend-swatch" style="background:${NO_DATA}"></span><span>Sem notificação</span></div>
    `;
  }

  const b=breaksObj.breaks;
  const rows=[
    {label:`${fmtB.format(b[3])} a ${fmtB.format(b[4])}`,color:MAP_COLORS[4]},
    {label:`${fmtB.format(b[2])} a ${fmtB.format(b[3])}`,color:MAP_COLORS[3]},
    {label:`${fmtB.format(b[1])} a ${fmtB.format(b[2])}`,color:MAP_COLORS[2]},
    {label:`${fmtB.format(b[0])} a ${fmtB.format(b[1])}`,color:MAP_COLORS[1]},
    {label:`até ${fmtB.format(b[0])}`,color:MAP_COLORS[0]},
    {label:"Sem notificação",color:NO_DATA}
  ];

  return `
    <strong>${ind}</strong>
    <div class="legend-meta">${method}</div>
    ${rows.map(r=>`
      <div class="legend-row">
        <span class="legend-swatch" style="background:${r.color}"></span>
        <span>${r.label}</span>
      </div>
    `).join("")}
  `;
}

function updateLegends(){
  if($("legend-map-uf"))$("legend-map-uf").innerHTML=legendHTML("Legenda — UFs",MAP_BREAKS.uf);
  if($("legend-map-mun"))$("legend-map-mun").innerHTML=legendHTML("Legenda — municípios",MAP_BREAKS.mun);
}

// ── Map rendering ──

function getPlotlyTheme(){
  const cs=getComputedStyle(document.documentElement);
  const v=(n,f)=>cs.getPropertyValue(n).trim()||f;
  const dark=document.documentElement.getAttribute("data-theme")==="dark";
  return {
    dark,
    bg:v("--page","#ffffff"),
    paper:v("--page","#ffffff"),
    ink:v("--ink","#1b2430"),
    font:v("--ink-2","#566170"),
    grid:v("--line","#dde2e8"),
    axis:v("--line-strong","#c3cad3"),
    data:v("--data","#b32d32"),
    muted:dark?"#3a424d":"#d3d8de",
    other:dark?"#808a97":"#8a94a0",
    series:dark?SERIES_DARK:SERIES_LIGHT,
    family:'"Source Sans 3", system-ui, -apple-system, "Segoe UI", sans-serif'
  };
}

function baseChartLayout(theme){
  return {
    plot_bgcolor:theme.bg,
    paper_bgcolor:theme.paper,
    font:{color:theme.font,family:theme.family,size:13},
    hoverlabel:{bgcolor:theme.ink,bordercolor:theme.ink,font:{color:theme.bg,family:theme.family,size:13}},
    bargap:.3,
    separators:",."
  };
}

function axisStyle(theme,extra={}){
  return {
    color:theme.font,
    gridcolor:theme.grid,
    linecolor:theme.axis,
    zeroline:false,
    ticks:"",
    automargin:true,
    title:{font:{size:13,color:theme.font}},
    ...extra,
    ...(extra.title&&typeof extra.title==="string"?{title:{text:extra.title,font:{size:13,color:theme.font},standoff:10}}:{})
  };
}

function baseLegend(theme){
  return {orientation:"h",x:0,xanchor:"left",y:1.02,yanchor:"bottom",font:{color:theme.ink,size:13}};
}

// Cor fixa por posição na seleção; além de 6 séries, as demais ficam em cinza.
function seriesColor(theme,i){
  return i<theme.series.length?theme.series[i]:theme.other;
}

function placeLabel(){
  const mun=$("mun")?.value.trim();
  const uf=$("uf")?.value;
  const region=$("region")?.value;
  if(mun){
    const r=DATA.find(x=>x.municipio===mun);
    return `em ${mun}${r?.uf?` (${r.uf})`:""}`;
  }
  if(uf)return UF_PLACE[uf]||`em ${uf}`;
  if(region)return `na região ${region}`;
  return "no Brasil";
}

function plural(n,one,many){return n===1?one:many;}

function renderReadout(total,nYears){
  const yl=yearsLabel();
  const period=yl==="Todos"?"todos os anos":yl;
  $("readout-title").textContent=`${diseaseLabel()} ${placeLabel()}, ${period}`;

  const casos=total.casos||0;
  const muns=total.municipios_com_notificacao||0;
  const ufs=total.ufs_com_notificacao||0;
  const inc=total.incidencia_100mil;
  const hasMun=!!$("mun")?.value.trim();
  const hasUF=!!$("uf")?.value;

  let html;
  if(casos===0){
    html="Nenhum caso notificado neste recorte.";
  }else{
    html=`<b>${fmt.format(casos)}</b> ${plural(casos,"caso notificado","casos notificados")}`;
    if(!hasMun){
      html+=` em <b>${fmt.format(muns)}</b> ${plural(muns,"município","municípios")}`;
      if(!hasUF)html+=` de <b>${fmt.format(ufs)}</b> ${plural(ufs,"UF","UFs")}`;
    }
    html+=".";
    if(Number.isFinite(inc)){
      html+=nYears>1
        ?` Taxa média de <b>${fmtRate(inc)}</b> casos por 100 mil habitantes ao ano.`
        :` Incidência de <b>${fmtRate(inc)}</b> por 100 mil habitantes.`;
    }
  }
  $("readout-text").innerHTML=html;
}

function initMaps(){
  if(typeof L==="undefined"){
    $("map-uf-status").textContent="Leaflet não carregou.";
    $("map-mun-status").textContent="Leaflet não carregou.";
    return false;
  }

  if(!MAP_UF){
    MAP_UF=L.map("map-uf",{scrollWheelZoom:false}).setView([-14.2,-51.9],4);
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png",{attribution:"© OpenStreetMap"}).addTo(MAP_UF);
  }

  if(!MAP_MUN){
    MAP_MUN=L.map("map-mun",{scrollWheelZoom:false}).setView([-14.2,-51.9],4);
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png",{attribution:"© OpenStreetMap"}).addTo(MAP_MUN);
  }

  return true;
}

async function renderMaps(ufRows,munRows,gen){
  if(!initMaps())return;

  prepareMapBreaks(ufRows,munRows);

  const ind=$("indicator").value;

  if(LAYER_UF){
    LAYER_UF.remove();
    LAYER_UF=null;
  }

  if(LAYER_MUN){
    LAYER_MUN.remove();
    LAYER_MUN=null;
  }

  const byUF=new Map(ufRows.map(r=>[r.uf,r]));

  if(GEO_UF){
    LAYER_UF=L.geoJSON(GEO_UF,{
      style:f=>{
        const sigla=getUFCode(f);
        const r=byUF.get(sigla);
        const v=r?Number(r[ind]||0):0;
        return{color:"#8a94a0",weight:.8,fillColor:colorForMap(v,"uf"),fillOpacity:r&&v>0?.88:.35};
      },
      onEachFeature:(f,l)=>{
        const p=f.properties||{};
        const sigla=getUFCode(f);
        const r=byUF.get(sigla);
        const nome=p.NOME_UF||sigla;
        if(r){
          l.bindPopup(`<strong>${escapeHtml(nome)} (${sigla})</strong><br>Casos no período: ${fmt.format(r.casos||0)}<br>População-ano: ${r.populacao?fmt.format(r.populacao):"—"}${r.populacao_estimada?" *":""}<br>Incidência por 100 mil: ${fmtRate(r.incidencia_100mil)}<br>Municípios com notificações: ${fmt.format(r.municipios_com_notificacao||0)}`);
        }else{
          l.bindPopup(`<strong>${escapeHtml(nome)} (${sigla})</strong><br>Sem notificação no filtro`);
        }
      }
    }).addTo(MAP_UF);

    try{MAP_UF.fitBounds(LAYER_UF.getBounds(),{padding:[15,15]});}catch(e){}
    $("map-uf-status").textContent=ind==="casos"?"Casos no período, por UF":"Incidência por 100 mil hab., por UF";
  }else{
    $("map-uf-status").textContent="data/ufs.geojson não encontrado";
  }

  await ensureGeoMun();
  if(gen!==undefined&&gen!==refreshGen)return;

  const byCode=new Map(munRows.map(r=>[r.cod_mun6,r]));

  if(GEO_MUN){
    LAYER_MUN=L.geoJSON(GEO_MUN,{
      style:f=>{
        const code=getMunCode(f);
        const r=byCode.get(code);
        const v=r?Number(r[ind]||0):0;
        return{color:"#a7afb9",weight:.3,fillColor:colorForMap(v,"mun"),fillOpacity:r&&v>0?.88:.12};
      },
      onEachFeature:(f,l)=>{
        const code=getMunCode(f);
        const r=byCode.get(code);
        const name=(f.properties&&f.properties.name)||r?.municipio||code;
        if(r){
          l.bindPopup(`<strong>${escapeHtml(name)} (${r.uf})</strong><br>Casos no período: ${fmt.format(r.casos||0)}<br>População-ano: ${r.populacao?fmt.format(r.populacao):"—"}${r.populacao_estimada?" *":""}<br>Incidência por 100 mil: ${fmtRate(r.incidencia_100mil)}`);
        }
      }
    }).addTo(MAP_MUN);

    try{MAP_MUN.fitBounds(LAYER_MUN.getBounds(),{padding:[15,15]});}catch(e){}
    $("map-mun-status").textContent="Clique em um município para ver os valores. Em cinza, municípios sem notificação no recorte.";
  }else{
    $("map-mun-status").textContent="data/municipios.geojson não encontrado";
  }

  updateLegends();
}

// ── Trend ──

function computeTrend(series){
  const ser=series.filter(r=>Number.isFinite(r.ano)).sort((a,b)=>a.ano-b.ano);
  if(ser.length<2)return "—";

  const first=ser[0].casos||0;
  const last=ser.at(-1).casos||0;

  if(first===0&&last>0)return "Emergente";
  if(first===0&&last===0)return "Estável";

  const delta=(last-first)/first*100;
  if(delta>10)return `Alta ${fmt1.format(delta)}%`;
  if(delta<-10)return `Queda ${fmt1.format(Math.abs(delta))}%`;
  return "Estável";
}

function updateFiltersScrollHint(){
  const el=document.querySelector(".filters");
  if(!el)return;
  const hasMore=el.scrollHeight-el.scrollTop-el.clientHeight>4;
  el.classList.toggle("has-more",hasMore);
}

function updateSegmentedButtons(){
  const ind=$("indicator").value;
  document.querySelectorAll(".segmented button").forEach(btn=>{
    const active=btn.dataset.indicator===ind;
    btn.classList.toggle("active",active);
    btn.setAttribute("aria-pressed",String(active));
  });
}

// ── Refresh ──

async function refresh(){
  const gen=++refreshGen;

  updateMuns();
  updateSegmentedButtons();
  writeURLState();

  const rows=filtered();
  const total=group(rows,[])[0]||{casos:0,populacao:null,incidencia_100mil:null,municipios_com_notificacao:0,ufs_com_notificacao:0,pop_cobertura:null};

  $("card-pop").textContent=total.populacao?fmt.format(total.populacao)+(total.populacao_estimada?" *":""):"—";

  const nYears=selectedYears().length||new Set(rows.map(r=>r.ano).filter(Number.isFinite)).size||1;
  const popMedia=total.populacao&&nYears?total.populacao/nYears:null;
  if($("card-pop-media")){
    $("card-pop-media").textContent=popMedia?fmt.format(Math.round(popMedia))+(total.populacao_estimada?" *":""):"—";
  }

  $("card-periodo").textContent=yearsLabel()==="Todos"?"Todos os anos":yearsLabel();
  renderReadout(total,nYears);
  $("card-cobertura").textContent=Number.isFinite(total.pop_cobertura)?`${fmt1.format(total.pop_cobertura)}%`:"—";

  const ser=group(rows,["ano"]).sort((a,b)=>a.ano-b.ano);
  $("card-tendencia").textContent=computeTrend(ser);

  renderSeriesChart();
  renderUFRanking();
  renderRegionStackedChart(rows);

  const incMin=num($("inc-min")?.value);
  const incMax=num($("inc-max")?.value);
  let mapTableRows=rows;
  if(Number.isFinite(incMin)||Number.isFinite(incMax)){
    const munGrouped=group(rows,["uf","cod_mun6","municipio"]);
    const validMuns=new Set(munGrouped.filter(r=>{
      const inc=r.incidencia_100mil;
      if(!Number.isFinite(inc))return false;
      if(Number.isFinite(incMin)&&inc<incMin)return false;
      if(Number.isFinite(incMax)&&inc>incMax)return false;
      return true;
    }).map(r=>r.cod_mun6));
    mapTableRows=rows.filter(r=>validMuns.has(r.cod_mun6));
  }

  const ufRows=group(mapTableRows,["uf"]);
  const munRows=group(mapTableRows,["uf","cod_mun6","municipio"]);

  renderMunicipalTable(munRows);
  await renderMaps(ufRows,munRows,gen);
  if(gen!==refreshGen)return;

  const comparisons=await loadComparisonDiseases();
  if(gen!==refreshGen)return;
  renderComparisonChart(comparisons);
  renderMunComparisonChart();
  renderUFComparisonChart();
  updateFiltersScrollHint();
}

const debouncedRefresh=debounce(()=>refresh(),300);

// ── Charts ──

function renderSeriesChart(){
  const el=$("series");

  if(typeof Plotly==="undefined"){
    el.innerHTML="<p class='caption'>O Plotly não carregou. Verifique a conexão.</p>";
    return;
  }

  const theme=getPlotlyTheme();
  // Série completa do local escolhido; os anos selecionados ficam em destaque.
  const all=group(filtered(true),["ano"]).sort((a,b)=>a.ano-b.ano);
  const sel=new Set(selectedYears());
  const isSel=a=>sel.size===0||sel.has(a);
  const x=all.map(r=>String(r.ano));
  const inc=all.map(r=>Number.isFinite(r.incidencia_100mil)?r.incidencia_100mil:null);

  const traces=[
    {
      x,
      y:all.map(r=>r.casos),
      type:"bar",
      name:"Casos",
      marker:{color:all.map(r=>isSel(r.ano)?theme.data:theme.muted)},
      hovertemplate:"%{y:,} casos<extra></extra>",
      xaxis:"x",yaxis:"y"
    },
    {
      x,
      y:inc,
      type:"scatter",
      mode:"lines+markers",
      name:"Incidência",
      line:{color:theme.data,width:2},
      marker:{size:7,color:all.map(r=>isSel(r.ano)?theme.data:theme.bg),line:{color:theme.data,width:1.5}},
      connectgaps:false,
      hovertemplate:"%{y:.3~g} por 100 mil<extra></extra>",
      xaxis:"x",yaxis:"y2"
    }
  ];

  const annot=(text,y)=>({text,xref:"paper",yref:"paper",x:0,y,xanchor:"left",yanchor:"bottom",showarrow:false,font:{size:13.5,color:theme.ink,family:theme.family}});

  Plotly.newPlot("series",traces,{
    ...baseChartLayout(theme),
    margin:{t:28,r:12,b:36,l:56},
    showlegend:false,
    hovermode:"x unified",
    xaxis:axisStyle(theme,{type:"category",showgrid:false,anchor:"y2"}),
    yaxis:axisStyle(theme,{domain:[.42,.93],rangemode:"tozero",tickformat:",~r"}),
    yaxis2:axisStyle(theme,{domain:[0,.27],rangemode:"tozero",nticks:3,tickformat:",~r"}),
    annotations:[annot("Casos notificados por ano",.95),annot("Incidência por 100 mil habitantes",.29)]
  },{responsive:true,displayModeBar:false});
}

function renderUFRanking(){
  const el=$("ufs");
  const ind=$("indicator").value;

  if(typeof Plotly==="undefined"){
    el.innerHTML="<p class='caption'>O Plotly não carregou.</p>";
    return;
  }

  const theme=getPlotlyTheme();

  const ufRank=group(rowsForSelectedYearsNoGeoFilters(),["uf"])
    .filter(r=>r.uf&&(r[ind]||0)>0)
    .sort((a,b)=>(b[ind]??-Infinity)-(a[ind]??-Infinity));

  const height=Math.max(220,Math.min(680,ufRank.length*22+60));
  el.style.height=height+"px";
  const chosen=$("uf").value;

  Plotly.newPlot("ufs",[{
    x:ufRank.map(r=>r[ind]),
    y:ufRank.map(r=>r.uf),
    type:"bar",
    orientation:"h",
    marker:{color:ufRank.map(r=>!chosen||r.uf===chosen?theme.data:theme.muted)},
    text:ufRank.map(r=>ind==="casos"?fmt.format(r[ind]||0):fmtRate(r[ind])),
    textposition:"outside",
    textfont:{color:theme.ink,size:12.5},
    cliponaxis:false,
    hovertemplate:"<b>%{y}</b>: %{text}<extra></extra>"
  }],{
    ...baseChartLayout(theme),
    height,
    bargap:.25,
    margin:{t:4,r:56,b:28,l:36},
    xaxis:axisStyle(theme,{rangemode:"tozero",tickformat:",~r"}),
    yaxis:axisStyle(theme,{categoryorder:"total ascending",showgrid:false})
  },{responsive:true,displayModeBar:false});
}

function renderRegionStackedChart(rows){
  const el=$("region-chart");
  const panel=$("region-panel");
  if(!el||!panel)return;

  if(typeof Plotly==="undefined"){
    el.innerHTML="<p class='subtle'>Plotly não carregou.</p>";
    return;
  }

  const theme=getPlotlyTheme();
  const ind=$("indicator").value;
  const regionColors=Object.fromEntries(Object.keys(REGIONS).map((reg,i)=>[reg,theme.series[i]]));

  const rowsWithRegion=rows.map(r=>({...r,region:lepRegionOfUF(r.uf)})).filter(r=>r.region);
  const grouped=group(rowsWithRegion,["ano","region"]);
  const byKey=new Map(grouped.map(g=>[`${g.ano}|${g.region}`,g]));

  const years=[...new Set(grouped.map(r=>r.ano))].sort((a,b)=>a-b);
  if(years.length<2){panel.style.display="none";return;}

  panel.style.display="";
  const cap=$("region-caption");
  if(cap)cap.textContent=ind==="casos"
    ?"Casos por ano, empilhados por região, nos anos selecionados."
    :"Incidência por 100 mil hab. em cada região, lado a lado (taxas não se somam).";
  const traces=Object.keys(REGIONS).map(reg=>({
    x:years.map(String),
    y:years.map(y=>byKey.get(`${y}|${reg}`)?.[ind]||0),
    name:reg,
    type:"bar",
    marker:{color:regionColors[reg],line:{color:theme.bg,width:1}},
    hovertemplate:`${reg}: %{y:,.4~g}<extra></extra>`
  }));

  Plotly.newPlot("region-chart",traces,{
    ...baseChartLayout(theme),
    // Taxas não se somam: com incidência, as barras ficam lado a lado.
    barmode:ind==="casos"?"stack":"group",
    bargroupgap:.08,
    hovermode:"x unified",
    margin:{t:36,r:12,b:36,l:56},
    xaxis:axisStyle(theme,{type:"category",showgrid:false}),
    yaxis:axisStyle(theme,{title:ind==="casos"?"Casos":"Incidência por 100 mil",rangemode:"tozero",tickformat:",~r"}),
    legend:{...baseLegend(theme),traceorder:"normal"}
  },{responsive:true,displayModeBar:false});
}

function renderMunicipalTable(munRows){
  const ind=$("indicator").value;
  TABLE_ALL_ROWS=munRows
    .filter(r=>(r[ind]||0)>0)
    .sort((a,b)=>(b[ind]??-Infinity)-(a[ind]??-Infinity));
  TABLE_PAGE=0;
  renderTablePage();
}

function renderTablePage(){
  const total=TABLE_ALL_ROWS.length;
  const totalPages=Math.max(1,Math.ceil(total/TABLE_PAGE_SIZE));
  if(TABLE_PAGE>=totalPages)TABLE_PAGE=totalPages-1;
  if(TABLE_PAGE<0)TABLE_PAGE=0;

  const start=TABLE_PAGE*TABLE_PAGE_SIZE;
  const page=TABLE_ALL_ROWS.slice(start,start+TABLE_PAGE_SIZE);

  $("table").innerHTML="<thead><tr><th scope=\"col\">#</th><th scope=\"col\">UF</th><th scope=\"col\">Código</th><th scope=\"col\">Município</th><th scope=\"col\">Casos</th><th scope=\"col\">População-ano</th><th scope=\"col\">Por 100 mil</th><th scope=\"col\">Pop. estimada</th></tr></thead><tbody>"+
    page.map((r,i)=>`<tr><td>${start+i+1}</td><td>${r.uf}</td><td>${r.cod_mun6}</td><td>${escapeHtml(r.municipio)}</td><td>${fmt.format(r.casos||0)}</td><td>${r.populacao?fmt.format(r.populacao)+(r.populacao_estimada?" *":""):"—"}</td><td>${fmtRate(r.incidencia_100mil)}</td><td>${r.populacao_estimada?"Sim":"Não"}</td></tr>`).join("")+
    "</tbody>";

  const pag=$("table-pagination");
  if(pag){
    pag.innerHTML=`
      <span class="page-info">${fmt.format(total)} ${plural(total,"município","municípios")}, página ${TABLE_PAGE+1} de ${totalPages}</span>
      <button id="page-first" type="button" class="btn-quiet" ${TABLE_PAGE===0?"disabled":""}>Primeira</button>
      <button id="page-prev" type="button" class="btn-quiet" ${TABLE_PAGE===0?"disabled":""}>Anterior</button>
      <button id="page-next" type="button" class="btn-quiet" ${TABLE_PAGE>=totalPages-1?"disabled":""}>Próxima</button>
      <button id="page-last" type="button" class="btn-quiet" ${TABLE_PAGE>=totalPages-1?"disabled":""}>Última</button>
    `;
    $("page-first").onclick=()=>{TABLE_PAGE=0;renderTablePage();};
    $("page-prev").onclick=()=>{TABLE_PAGE--;renderTablePage();};
    $("page-next").onclick=()=>{TABLE_PAGE++;renderTablePage();};
    $("page-last").onclick=()=>{TABLE_PAGE=Math.ceil(total/TABLE_PAGE_SIZE)-1;renderTablePage();};
  }
}

// ── Comparison ──

async function loadComparisonDiseases(){
  const el=$("compare");
  if(!el)return [];
  const codes=[...el.selectedOptions].map(o=>o.value);
  if(codes.length===0)return [];

  toast(`Carregando ${codes.length} doença(s) para comparação...`,"info",2000);
  const results=[];
  for(const code of codes){
    if(CACHE[code]){
      results.push({code,data:CACHE[code],name:MANIFEST.find(d=>d.codigo===code)?.doenca||code});
      continue;
    }
    try{
      const item=MANIFEST.find(d=>d.codigo===code);
      if(!item)continue;
      const res=await fetch(item.arquivo+`?v=${VERSION}`);
      if(!res.ok){toast(`Erro ao carregar ${item.doenca}`,"warn");continue;}
      const data=parseCSV(await res.text()).map(norm).filter(r=>r.doenca&&r.cod_mun6&&Number.isFinite(r.ano));
      CACHE[code]=data;
      results.push({code,data,name:item.doenca});
    }catch(e){
      toast("Erro ao carregar doença para comparação","error");
    }
  }
  return results;
}

function renderComparisonChart(comparisons){
  const panel=$("compare-panel");
  const el=$("compare-chart");
  if(!panel||!el)return;

  if(!comparisons||comparisons.length===0){
    panel.style.display="none";
    return;
  }

  panel.style.display="";
  if(typeof Plotly==="undefined")return;

  const theme=getPlotlyTheme();
  const ind=$("indicator").value;
  const mainName=diseaseLabel();

  const region=$("region").value;
  const uf=$("uf").value;
  const mun=$("mun").value.trim();

  const mainAllYears=DATA.filter(r=>
    (!region||lepRegionOfUF(r.uf)===region)&&
    (!uf||r.uf===uf)&&
    (!mun||r.municipio===mun)
  );
  const mainSer=group(mainAllYears,["ano"]).sort((a,b)=>a.ano-b.ano);

  const traces=[{
    x:mainSer.map(r=>String(r.ano)),
    y:mainSer.map(r=>r[ind]||0),
    type:"scatter",mode:"lines+markers",
    name:mainName,
    line:{color:seriesColor(theme,0),width:2.5},marker:{size:6}
  }];

  comparisons.forEach((comp,i)=>{
    const filt=comp.data.filter(r=>
      (!region||lepRegionOfUF(r.uf)===region)&&
      (!uf||r.uf===uf)&&
      (!mun||r.municipio===mun)
    );
    const ser=group(filt,["ano"]).sort((a,b)=>a.ano-b.ano);
    traces.push({
      x:ser.map(r=>String(r.ano)),
      y:ser.map(r=>r[ind]||0),
      type:"scatter",mode:"lines+markers",
      name:comp.name,
      line:{color:seriesColor(theme,i+1),width:2},marker:{size:6}
    });
  });

  Plotly.newPlot("compare-chart",traces,{
    ...baseChartLayout(theme),
    hovermode:"x unified",
    margin:{t:36,r:12,b:36,l:56},
    xaxis:axisStyle(theme,{type:"category",showgrid:false}),
    yaxis:axisStyle(theme,{title:indicatorLabel(),rangemode:"tozero",tickformat:",~r"}),
    legend:baseLegend(theme)
  },{responsive:true,displayModeBar:false});
}

function renderMunComparisonChart(){
  const panel=$("compare-mun-panel");
  const el=$("compare-mun-chart");
  if(!panel||!el)return;

  const sel=$("compare-mun");
  const codes=sel?[...sel.selectedOptions].map(o=>o.value):[];

  if(codes.length===0){
    panel.style.display="none";
    return;
  }

  panel.style.display="";
  if(typeof Plotly==="undefined")return;

  const theme=getPlotlyTheme();
  const ind=$("indicator").value;

  const traces=codes.map((code,i)=>{
    const rows=DATA.filter(r=>r.cod_mun6===code);
    const ser=group(rows,["ano"]).sort((a,b)=>a.ano-b.ano);
    const label=rows[0]?`${rows[0].municipio} (${rows[0].uf})`:code;
    return{
      x:ser.map(r=>String(r.ano)),
      y:ser.map(r=>r[ind]||0),
      type:"scatter",mode:"lines+markers",
      name:label,
      line:{color:seriesColor(theme,i),width:2},marker:{size:6}
    };
  });

  Plotly.newPlot("compare-mun-chart",traces,{
    ...baseChartLayout(theme),
    hovermode:"x unified",
    margin:{t:36,r:12,b:36,l:56},
    xaxis:axisStyle(theme,{type:"category",showgrid:false}),
    yaxis:axisStyle(theme,{title:indicatorLabel(),rangemode:"tozero",tickformat:",~r"}),
    legend:baseLegend(theme)
  },{responsive:true,displayModeBar:false});
}

function renderUFComparisonChart(){
  const panel=$("compare-uf-panel");
  const el=$("compare-uf-chart");
  if(!panel||!el)return;

  const sel=$("compare-uf");
  const ufs=sel?[...sel.selectedOptions].map(o=>o.value):[];

  if(ufs.length===0){
    panel.style.display="none";
    return;
  }

  panel.style.display="";
  if(typeof Plotly==="undefined")return;

  const theme=getPlotlyTheme();
  const ind=$("indicator").value;

  const traces=ufs.map((uf,i)=>{
    const rows=DATA.filter(r=>r.uf===uf);
    const ser=group(rows,["ano"]).sort((a,b)=>a.ano-b.ano);
    return{
      x:ser.map(r=>String(r.ano)),
      y:ser.map(r=>r[ind]||0),
      type:"scatter",mode:"lines+markers",
      name:uf,
      line:{color:seriesColor(theme,i),width:2},marker:{size:6}
    };
  });

  Plotly.newPlot("compare-uf-chart",traces,{
    ...baseChartLayout(theme),
    hovermode:"x unified",
    margin:{t:36,r:12,b:36,l:56},
    xaxis:axisStyle(theme,{type:"category",showgrid:false}),
    yaxis:axisStyle(theme,{title:indicatorLabel(),rangemode:"tozero",tickformat:",~r"}),
    legend:baseLegend(theme)
  },{responsive:true,displayModeBar:false});
}

// ── Chart export ──

function downloadPlotlyChart(divId,label,title){
  if(typeof Plotly==="undefined")return;
  const disease=($("disease")?.value||"doenca").toLowerCase();
  const years=yearsLabel().replaceAll(" ","_").replaceAll(",","-").replaceAll("–","-");
  const filename=`epibrasil_${label}_${disease}_${years}.png`;
  const theme=getPlotlyTheme();

  const src=document.getElementById(divId);
  if(!src||!src.data)return;

  const clone=document.createElement("div");
  clone.style.cssText="position:fixed;left:-9999px;top:0;width:1200px;height:700px;visibility:hidden";
  document.body.appendChild(clone);

  const exportLayout=JSON.parse(JSON.stringify(src.layout||{}));
  exportLayout.title={text:title,font:{size:18,color:theme.ink,family:theme.family},x:0.02,xanchor:"left"};
  exportLayout.margin={t:60,r:(exportLayout.margin||{}).r||70,b:90,l:(exportLayout.margin||{}).l||60};
  exportLayout.legend={orientation:"h",y:-0.06,x:0,xanchor:"left",yanchor:"top",font:{color:theme.ink,family:theme.family}};
  exportLayout.plot_bgcolor=theme.bg;
  exportLayout.paper_bgcolor=theme.paper;
  exportLayout.font={color:theme.font,family:theme.family};

  Plotly.newPlot(clone,JSON.parse(JSON.stringify(src.data)),exportLayout,{staticPlot:true})
    .then(()=>Plotly.toImage(clone,{format:"png",width:1200,height:700}))
    .then(dataUrl=>{
      Plotly.purge(clone);
      clone.remove();
      const a=document.createElement("a");
      a.href=dataUrl;
      a.download=filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      toast("Gráfico exportado","success",2000);
    })
    .catch(()=>{
      try{Plotly.purge(clone);}catch(e){}
      clone.remove();
      toast("Erro ao exportar gráfico","error");
    });
}

// ── Helpers ──

function escapeHtml(s){
  return String(s??"").replace(/[&<>"']/g,m=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#039;"}[m]));
}

function csvEscape(value){
  if(value===null||value===undefined)return "";
  const s=String(value);
  if(/[",\n\r;]/.test(s))return `"${s.replace(/"/g,'""')}"`;
  return s;
}

function downloadText(content,filename,type){
  const blob=new Blob([content],{type:type||"text/plain;charset=utf-8"});
  const url=URL.createObjectURL(blob);
  const a=document.createElement("a");
  a.href=url;
  a.download=filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function downloadFilteredCSV(){
  const rows=filtered();
  const headers=["doenca","doenca_nome","cod_mun6","municipio","uf","ano","casos","populacao","populacao_estimada","incidencia_100mil"];
  const csv=[
    headers.join(","),
    ...rows.map(r=>headers.map(h=>csvEscape(h==="incidencia_100mil"&&Number.isFinite(r[h])?r[h].toFixed(6):r[h])).join(","))
  ].join("\n");

  const disease=($("disease")?.value||"doenca").toLowerCase();
  const years=yearsLabel().replaceAll(" ","_").replaceAll(",","-").replaceAll("–","-");
  downloadText(csv,`epibrasil_${disease}_${years}_filtrado.csv`,"text/csv;charset=utf-8");
}

// ── SVG export ──

function featureRings(geometry){
  if(!geometry)return [];
  if(geometry.type==="Polygon")return geometry.coordinates;
  if(geometry.type==="MultiPolygon")return geometry.coordinates.flat();
  return [];
}

function allCoords(features){
  const coords=[];
  for(const f of features){
    for(const ring of featureRings(f.geometry)){
      for(const c of ring){
        if(Array.isArray(c)&&c.length>=2)coords.push(c);
      }
    }
  }
  return coords;
}

function buildCleanMapSVG(kind){
  const isUF=kind==="uf";
  const geo=isUF?GEO_UF:GEO_MUN;

  if(!geo||!geo.features){
    toast("GeoJSON não carregado","warn");
    return null;
  }

  const rows=filtered();
  const ind=$("indicator").value;
  const grouped=isUF?group(rows,["uf"]):group(rows,["uf","cod_mun6","municipio"]);
  const values=grouped.map(r=>Number(r[ind]||0));
  const method=$("map-class").value;
  const breaks=makeBreaks(values,method);
  const byKey=new Map(grouped.map(r=>[isUF?r.uf:r.cod_mun6,r]));

  const features=geo.features;
  const coords=allCoords(features);

  if(coords.length===0){
    toast("Coordenadas do mapa não encontradas","warn");
    return null;
  }

  let minX=Infinity,maxX=-Infinity,minY=Infinity,maxY=-Infinity;
  for(const c of coords){
    if(c[0]<minX)minX=c[0];
    if(c[0]>maxX)maxX=c[0];
    if(c[1]<minY)minY=c[1];
    if(c[1]>maxY)maxY=c[1];
  }

  const W=1600;
  const H=1100;
  const mapX=70;
  const mapY=150;
  const mapW=1080;
  const mapH=850;
  const legendX=1210;
  const legendY=250;

  const project=([lon,lat])=>{
    const x=mapX+(lon-minX)/(maxX-minX)*mapW;
    const y=mapY+(maxY-lat)/(maxY-minY)*mapH;
    return [x,y];
  };

  const pathFromFeature=f=>featureRings(f.geometry).map(ring=>{
    return ring.map((c,i)=>{
      const [x,y]=project(c);
      return `${i===0?"M":"L"}${x.toFixed(1)},${y.toFixed(1)}`;
    }).join(" ")+" Z";
  }).join(" ");

  const getKey=f=>isUF?getUFCode(f):getMunCode(f);

  const paths=features.map(f=>{
    const key=getKey(f);
    const row=byKey.get(key);
    const value=row?Number(row[ind]||0):0;
    const fill=colorFromBreaks(value,breaks);
    const stroke=isUF?"#8a94a0":"#a7afb9";
    const strokeWidth=isUF?"1.4":".35";
    return `<path d="${pathFromFeature(f)}" fill="${fill}" stroke="${stroke}" stroke-width="${strokeWidth}"/>`;
  }).join("\n");

  const title=`${diseaseLabel()} ${placeLabel()}: ${indicatorLabel()==="Casos"?"casos notificados":"incidência por 100 mil hab."}`;
  const subtitle=`${isUF?"Por UF":"Por município"}, ${yearsLabel()==="Todos"?"todos os anos":yearsLabel()}. Fonte: SINAN/DATASUS; população: IBGE/SIDRA.`;
  const methodLabel=$("map-class")?.selectedOptions?.[0]?.textContent||"Intervalos iguais";

  let legend="";
  if(breaks){
    const legendRows=[
      {label:`${fmt1.format(breaks[3])} a ${fmt1.format(breaks[4])}`,color:MAP_COLORS[4]},
      {label:`${fmt1.format(breaks[2])} a ${fmt1.format(breaks[3])}`,color:MAP_COLORS[3]},
      {label:`${fmt1.format(breaks[1])} a ${fmt1.format(breaks[2])}`,color:MAP_COLORS[2]},
      {label:`${fmt1.format(breaks[0])} a ${fmt1.format(breaks[1])}`,color:MAP_COLORS[1]},
      {label:`até ${fmt1.format(breaks[0])}`,color:MAP_COLORS[0]},
      {label:"Sem notificação",color:NO_DATA}
    ];

    legend=legendRows.map((r,i)=>`
      <rect x="${legendX}" y="${legendY+90+i*44}" width="30" height="22" rx="3" fill="${r.color}" stroke="#c3cad3"/>
      <text x="${legendX+46}" y="${legendY+107+i*44}" font-size="24" fill="#1b2430">${escapeHtml(r.label)}</text>
    `).join("");
  }

  return `
    <svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
      <rect width="100%" height="100%" fill="#ffffff"/>
      <text x="70" y="70" font-family="'Source Sans 3', Arial, sans-serif" font-size="42" font-weight="700" fill="#1b2430">${escapeHtml(title)}</text>
      <text x="70" y="112" font-family="'Source Sans 3', Arial, sans-serif" font-size="22" fill="#566170">${escapeHtml(subtitle)}</text>
      <g>${paths}</g>
      <rect x="${legendX-32}" y="${legendY-54}" width="350" height="390" rx="10" fill="#ffffff" stroke="#c3cad3"/>
      <text x="${legendX}" y="${legendY}" font-family="'Source Sans 3', Arial, sans-serif" font-size="28" font-weight="700" fill="#1b2430">Legenda</text>
      <text x="${legendX}" y="${legendY+38}" font-family="'Source Sans 3', Arial, sans-serif" font-size="20" fill="#566170">${escapeHtml(indicatorLabel())}</text>
      <text x="${legendX}" y="${legendY+66}" font-family="'Source Sans 3', Arial, sans-serif" font-size="18" fill="#566170">Classificação: ${escapeHtml(methodLabel)}</text>
      ${legend}
      <text x="70" y="1060" font-family="'Source Sans 3', Arial, sans-serif" font-size="18" fill="#566170">
        EpiBrasil (leprechas.github.io/epibrasil-painel). Uso exploratório; não substitui os sistemas oficiais de vigilância.
      </text>
    </svg>`;
}

async function downloadCleanMap(kind){
  if(kind==="mun")await ensureGeoMun();
  const svg=buildCleanMapSVG(kind);
  if(!svg)return;

  const disease=($("disease")?.value||"doenca").toLowerCase();
  const years=yearsLabel().replaceAll(" ","_").replaceAll(",","-").replaceAll("–","-");

  if(kind==="mun"){
    downloadText(svg,`epibrasil_mapa_municipal_${disease}_${years}.svg`,"image/svg+xml;charset=utf-8");
    return;
  }

  const svgBlob=new Blob([svg],{type:"image/svg+xml;charset=utf-8"});
  const url=URL.createObjectURL(svgBlob);
  const img=new Image();

  img.onload=()=>{
    const canvas=document.createElement("canvas");
    canvas.width=1600;
    canvas.height=1100;
    const ctx=canvas.getContext("2d");
    ctx.fillStyle="#ffffff";
    ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.drawImage(img,0,0);
    URL.revokeObjectURL(url);

    canvas.toBlob(blob=>{
      if(!blob){
        downloadText(svg,`epibrasil_mapa_${kind}.svg`,"image/svg+xml;charset=utf-8");
        return;
      }

      const a=document.createElement("a");
      a.href=URL.createObjectURL(blob);
      a.download=`epibrasil_mapa_${kind}_${disease}_${years}.png`;
      document.body.appendChild(a);
      a.click();
      URL.revokeObjectURL(a.href);
      a.remove();
    },"image/png");
  };

  img.onerror=()=>{
    URL.revokeObjectURL(url);
    downloadText(svg,`epibrasil_mapa_${kind}.svg`,"image/svg+xml;charset=utf-8");
  };

  img.src=url;
}

// ── Modal ──

function openModal(){
  const modal=$("lep-about-modal");
  if(modal){
    modal.classList.add("open");
    modal.setAttribute("aria-hidden","false");
    modal.querySelector("button")?.focus();
  }
}

function closeModal(){
  const modal=$("lep-about-modal");
  if(modal){
    modal.classList.remove("open");
    modal.setAttribute("aria-hidden","true");
    $("about-panel-btn")?.focus();
  }
}

// ── Disease change ──

async function diseaseChanged(){
  const ok=await loadDisease($("disease").value);
  if(!ok)return;
  populateCompareSelect();
  setupFilters();
  await refresh();
}

// ── Init ──

async function init(){
  showLoading();

  const urlState=readURLState();

  const [manRes,ufRes]=await Promise.all([
    fetch(MANIFEST_URL),
    fetch(GEO_UF_URL).catch(()=>null)
  ]);

  if(!manRes.ok){
    toast("Manifesto de dados não encontrado","error");
    throw new Error("Manifesto de dados não encontrado");
  }

  MANIFEST=await manRes.json();
  if(ufRes&&ufRes.ok)GEO_UF=await ufRes.json();
  else toast("GeoJSON das UFs não encontrado","warn");

  await loadPopulation();
  setupDiseaseSelect();

  if(urlState.disease&&MANIFEST.some(d=>d.codigo===urlState.disease)){
    $("disease").value=urlState.disease;
  }

  await loadDisease($("disease").value);
  setupFilters();

  if(urlState.region)$("region").value=urlState.region;
  if(urlState.uf)$("uf").value=urlState.uf;
  if(urlState.mun)$("mun").value=urlState.mun;
  if(urlState.indicator)$("indicator").value=urlState.indicator;
  if(urlState.mapClass)$("map-class").value=urlState.mapClass;
  if(urlState.years){
    const valid=urlState.years.filter(y=>allAvailableYears().includes(y));
    if(valid.length)setSelectedYears(valid);
  }

  await refresh();
  hideLoading();

  if("serviceWorker" in navigator){
    navigator.serviceWorker.register("sw.js").then(reg=>{
      reg.update().catch(()=>{});
    }).catch(()=>{});

    let reloaded=false;
    navigator.serviceWorker.addEventListener("controllerchange",()=>{
      if(reloaded)return;
      reloaded=true;
      location.reload();
    });
  }
}

// ── Event listeners ──

$("apply").onclick=()=>refresh();
$("clear").onclick=()=>{
  $("region").value="";
  $("uf").value="";
  $("mun").value="";
  if($("inc-min"))$("inc-min").value="";
  if($("inc-max"))$("inc-max").value="";
  if($("compare"))[...$("compare").options].forEach(o=>o.selected=false);
  if($("compare-mun"))[...$("compare-mun").options].forEach(o=>o.selected=false);
  if($("compare-uf"))[...$("compare-uf").options].forEach(o=>o.selected=false);
  if($("compare-search"))$("compare-search").value="";
  if($("compare-mun-search"))$("compare-mun-search").value="";
  if($("compare-uf-search"))$("compare-uf-search").value="";
  const ys=allAvailableYears();
  if(ys.length)setSelectedYears([ys.at(-1)]);
  setupFilters();
  refresh();
};

$("all-years").onclick=()=>{setSelectedYears(allAvailableYears());refresh();};
$("last-year").onclick=()=>{const ys=allAvailableYears();if(ys.length)setSelectedYears([ys.at(-1)]);refresh();};
$("region").onchange=()=>{$("uf").value="";$("mun").value="";setupFilters();debouncedRefresh();};
$("uf").onchange=()=>{$("mun").value="";debouncedRefresh();};
$("disease").onchange=diseaseChanged;
$("year").onchange=debouncedRefresh;
$("indicator").onchange=debouncedRefresh;
$("map-class").onchange=debouncedRefresh;
$("download-csv").onclick=downloadFilteredCSV;
$("download-map-uf-clean").onclick=()=>downloadCleanMap("uf");
$("download-map-mun-clean").onclick=()=>downloadCleanMap("mun");
$("download-series-png").onclick=()=>downloadPlotlyChart("series","serie",`${diseaseLabel()} — Série histórica | ${yearsLabel()}`);
$("download-uf-png").onclick=()=>downloadPlotlyChart("ufs","ranking_ufs",`${diseaseLabel()} — Ranking de UFs | ${yearsLabel()}`);
$("download-compare-png").onclick=()=>downloadPlotlyChart("compare-chart","comparacao",`Comparação de doenças — ${indicatorLabel()} | ${yearsLabel()}`);
$("download-region-png").onclick=()=>downloadPlotlyChart("region-chart","regioes",`${diseaseLabel()} — Casos por região | ${yearsLabel()}`);
$("download-compare-mun-png").onclick=()=>downloadPlotlyChart("compare-mun-chart","comparacao_municipios",`${diseaseLabel()} — Comparação entre municípios | ${indicatorLabel()}`);
$("download-compare-uf-png").onclick=()=>downloadPlotlyChart("compare-uf-chart","comparacao_ufs",`${diseaseLabel()} — Comparação entre UFs | ${indicatorLabel()}`);
$("compare-mun").onchange=debouncedRefresh;
$("compare-uf").onchange=debouncedRefresh;
wireCompareSearch("compare-search","compare");
wireCompareSearch("compare-mun-search","compare-mun");
wireCompareSearch("compare-uf-search","compare-uf");
$("about-panel-btn").onclick=openModal;
$("close-about-modal").onclick=closeModal;
$("lep-about-modal").addEventListener("click",e=>{if(e.target.id==="lep-about-modal")closeModal();});
$("lep-about-modal").addEventListener("keydown",e=>{
  if(e.key!=="Tab")return;
  const modal=$("lep-about-modal");
  if(!modal.classList.contains("open"))return;

  const focusable=[...modal.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')]
    .filter(el=>!el.disabled&&el.offsetParent!==null);
  if(focusable.length===0)return;

  const first=focusable[0];
  const last=focusable[focusable.length-1];

  if(e.shiftKey&&document.activeElement===first){
    e.preventDefault();
    last.focus();
  }else if(!e.shiftKey&&document.activeElement===last){
    e.preventDefault();
    first.focus();
  }
});
$("theme-toggle").onclick=toggleTheme;

$("copy-citation").onclick=()=>{
  const txt=$("lep-citation")?.textContent.trim()||"";
  if(navigator.clipboard){
    navigator.clipboard.writeText(txt).then(()=>toast("Citação copiada","success",2000));
  }
};

document.addEventListener("keydown",e=>{
  if(e.key==="Escape")closeModal();
});

document.addEventListener("click",e=>{
  const icon=e.target.closest(".term");
  document.querySelectorAll(".term.is-open").forEach(el=>{
    if(el!==icon)el.classList.remove("is-open");
  });
  if(icon){
    e.stopPropagation();
    icon.classList.toggle("is-open");
  }
});

document.querySelectorAll(".segmented button").forEach(btn=>{
  btn.addEventListener("click",()=>{
    $("indicator").value=btn.dataset.indicator;
    debouncedRefresh();
  });
});

window.addEventListener("resize",debounce(()=>{
  if(typeof Plotly!=="undefined"){
    ["series","ufs","compare-chart","region-chart","compare-mun-chart","compare-uf-chart"].forEach(id=>{
      const el=$(id);
      if(el&&el.data)Plotly.Plots.resize(el);
    });
  }
  updateFiltersScrollHint();
},250));

document.querySelector(".filters")?.addEventListener("scroll",debounce(updateFiltersScrollHint,50));

window.addEventListener("popstate",()=>{
  const state=readURLState();
  if(state.disease&&$("disease").value!==state.disease){
    $("disease").value=state.disease;
    diseaseChanged();
  }
});

init().catch(e=>{
  hideLoading();
  $("row-count").textContent="Não foi possível carregar os dados.";
  toast("Erro ao inicializar: "+e.message,"error",8000);
});
