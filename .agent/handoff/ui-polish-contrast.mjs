const hex=h=>[1,3,5].map(i=>parseInt(h.slice(i,i+2),16)/255);
const lin=c=>c<=0.04045?c/12.92:((c+0.055)/1.055)**2.4;
const L=([r,g,b])=>0.2126*lin(r)+0.7152*lin(g)+0.0722*lin(b);
const cr=(a,b)=>{const x=L(a),y=L(b);return (Math.max(x,y)+0.05)/(Math.min(x,y)+0.05)};
const over=(fg,a,bg)=>fg.map((c,i)=>c*a+bg[i]*(1-a)); // sRGB-space compositing, as browsers do
function oklch(l,c,h){const hr=h*Math.PI/180,a=c*Math.cos(hr),b=c*Math.sin(hr);
 const l_=l+0.3963377774*a+0.2158037573*b,m_=l-0.1055613458*a-0.0638541728*b,s_=l-0.0894841844*a-1.2914855480*b;
 const [L3,M3,S3]=[l_**3,m_**3,s_**3];
 const r=4.0767416621*L3-3.3077115913*M3+0.2309699292*S3,g=-1.2684380046*L3+2.6097574011*M3-0.3413193965*S3,bb=-0.0041960771*L3-0.7034186147*M3+1.7076147010*S3;
 const enc=x=>{x=Math.min(1,Math.max(0,x));return x<=0.0031308?12.92*x:1.055*x**(1/2.4)-0.055};return [enc(r),enc(g),enc(bb)]}
const blue400=hex('#5cb2fa'), blue300=hex('#92cffd'), blue500=hex('#0a84ff');
const out=[];
// LIGHT glass: canvas #f4f6fb; lobes at peak
const lc=hex('#f4f6fb');
const lightBgs={ 'primary-400 lobe 40%':over(blue400,.40,lc), 'accent lobe (primary-500 22%)':over(blue500,.22,lc), 'canvas':lc};
const surfacesL={well:[[1,1,1],.88],chrome:[hex('#f8fafc'),.80],card:[[1,1,1],.78]};
const textsL={muted:'#475569',default:'#334155'};
for(const [bn,bg] of Object.entries(lightBgs))for(const [sn,[c,a]] of Object.entries(surfacesL)){const s=over(c,a,bg);for(const [tn,t] of Object.entries(textsL))out.push(['light',bn,sn,tn,cr(hex(t),s).toFixed(2)])}
// DARK glass
const dc=hex('#090d16');
const darkBgs={'primary-400 lobe 34%':over(blue400,.34,dc),'accent lobe (primary-600 34%)':over(hex('#0968d6'),.34,dc),'canvas':dc};
const surfacesD={well:[hex('#0b0f19'),.78],chrome:[hex('#0d121e'),.62],card:[hex('#0f172a'),.60]};
const textsD={muted:'#a5b2c4',default:'#e2e8f0',primary400:'#5cb2fa'};
for(const [bn,bg] of Object.entries(darkBgs))for(const [sn,[c,a]] of Object.entries(surfacesD)){const s=over(c,a,bg);for(const [tn,t] of Object.entries(textsD))out.push(['dark',bn,sn,tn,cr(hex(t),s).toFixed(2)])}
// Light primary text on chrome (active tab label, links)
out.push(['light','primary-400 lobe','chrome','primary-600 #0968d6',cr(hex('#0968d6'),over(hex('#f8fafc'),.8,lightBgs['primary-400 lobe 40%'])).toFixed(2)]);
// Light selection row: primary/14 over well — text default
const wellL=over([1,1,1],.88,lightBgs['primary-400 lobe 40%']);
console.log('light selected row bg vs well (3:1 needed for UI):',cr(over(hex('#0968d6'),.14,wellL),wellL).toFixed(2));
const wellD=over(hex('#0b0f19'),.78,darkBgs['primary-400 lobe 34%']);
console.log('dark  selected row bg vs well:',cr(over(hex('#5cb2fa'),.14,wellD),wellD).toFixed(2));
console.log('classic light selected primary/25 vs white:',cr(over(hex('#0968d6'),.25,[1,1,1]),[1,1,1]).toFixed(2));
for(const r of out.sort((a,b)=>a[4]-b[4]).filter(r=>r[2]==='well'||r[4]<7).slice(0,14))console.log(r.join(' | '));
