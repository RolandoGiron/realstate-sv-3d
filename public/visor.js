import { identity, programFor } from './proyeccion.js';
import { miradaInicial, girar, ajustarCampo, radianes as rad } from './mirada.js';

const el=id=>document.getElementById(id);

export async function startViewer(scenes) {
  const canvas=el('pano');
  const gl=canvas.getContext('webgl',{alpha:false,antialias:false,preserveDrawingBuffer:false});
  if (!gl) throw new Error('El dispositivo no admite WebGL.');
  const program=programFor(gl);gl.useProgram(program);
  const buffer=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,buffer);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,3,-1,-1,3]),gl.STATIC_DRAW);
  const loc=gl.getAttribLocation(program,'p');gl.enableVertexAttribArray(loc);gl.vertexAttribPointer(loc,2,gl.FLOAT,false,0,0);
  const uniform=name=>gl.getUniformLocation(program,name);
  const optics=uniform('optics'),rotation=uniform('rotation'),angles=uniform('angles');
  gl.uniform1i(uniform('pano'),0);
  let mirada = miradaInicial();
  let tex, index=0, active=false, session=null, space, layer, loading=0;
  const maxTexture=gl.getParameter(gl.MAX_TEXTURE_SIZE);
  const cancelPointers=new Map();
  function draw(x,y,ox,oy,matrix,heading,tilt) {
    gl.uniform4f(optics,x,y,ox,oy);gl.uniformMatrix3fv(rotation,false,matrix);gl.uniform2f(angles,heading,tilt);gl.drawArrays(gl.TRIANGLES,0,3);
  }
  function render() {
    if (!active || !tex || session) return;
    const ratio=Math.min(1.6,window.devicePixelRatio || 1);
    const w=Math.max(1,Math.round(canvas.clientWidth*ratio)), h=Math.max(1,Math.round(canvas.clientHeight*ratio));
    if (canvas.width!==w || canvas.height!==h) {canvas.width=w;canvas.height=h;}
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.viewport(0,0,w,h);
    const tan=Math.tan(rad(mirada.campo)/2);draw(tan*w/h,tan,0,0,identity,mirada.giro,mirada.inclinacion);
  }
  function display(value) {
    active=value;canvas.hidden=!value;el('backdrop').hidden=value;el('launch').hidden=value;el('tour-tools').hidden=!value;
    if (!value) cancelPointers.clear();
  }
  function reset() {mirada=miradaInicial(scenes[index].rumbo);render();}
  function close() {
    loading++; if (session) session.end().catch(()=>{});
    display(false);if (tex) gl.deleteTexture(tex);tex=null;
    el('tour-msg').textContent='';el('launch').focus();
  }
  async function open(i) {
    const task=++loading;
    const scene=scenes[i];
    const image=new Image();image.src=scene.panorama;
    try {
      await image.decode();
      if(task!==loading) return;
      if (Math.abs(image.width/image.height-2)>.04) throw new Error('Se necesita una panorámica 2:1.');
      let pixels=image;
      if(image.width>maxTexture) {
        pixels=document.createElement('canvas');pixels.width=maxTexture;pixels.height=Math.round(maxTexture/2);
        pixels.getContext('2d').drawImage(image,0,0,pixels.width,pixels.height);
      }
      const next=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,next);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RGB,gl.RGB,gl.UNSIGNED_BYTE,pixels);
      if (gl.getError()!==gl.NO_ERROR) {gl.deleteTexture(next);throw new Error('Textura no disponible');}
      if (tex) gl.deleteTexture(tex);tex=next;index=i;
      el('scene').value=String(i);el('scene-tag').textContent=scene.nombre;el('backdrop').src=scene.foto;el('backdrop').alt=scene.nombre;
      display(true);reset();if(!session) canvas.focus({preventScroll:true});
      el('tour-msg').textContent='Arrastra o usa las flechas. Usa dos dedos para acercar.';
      if(navigator.xr && window.isSecureContext) {
        try { el('vr').hidden=!(await navigator.xr.isSessionSupported('immersive-vr')); } catch {el('vr').hidden=true;}
      }
    } catch(e) {
      if(task!==loading) return;
      close();el('tour-msg').textContent='El panorama no se pudo cargar. La fotografía sigue disponible.';throw e;
    }
  }
  function move(dx,dy) {girar(mirada,dx,dy);render();}
  el('left').onclick=()=>move(-rad(23),0);el('right').onclick=()=>move(rad(23),0);
  el('reset-view').onclick=reset;el('close-view').onclick=close;
  canvas.onkeydown=e=>{
    const commands={ArrowLeft:()=>move(-.12,0),ArrowRight:()=>move(.12,0),ArrowUp:()=>move(0,.12),ArrowDown:()=>move(0,-.12),
      '+':()=>{ajustarCampo(mirada,mirada.campo-5);render();},'-':()=>{ajustarCampo(mirada,mirada.campo+5);render();},Home:reset,Escape:close};
    if(commands[e.key]) {e.preventDefault();commands[e.key]();}
  };
  canvas.onpointerdown=e=>{canvas.setPointerCapture(e.pointerId);cancelPointers.set(e.pointerId,[e.clientX,e.clientY]);};
  const distance=()=>{const [a,b]=Array.from(cancelPointers.values());return a&&b?Math.hypot(a[0]-b[0],a[1]-b[1]):0;};
  canvas.onpointermove=e=>{
    const before=cancelPointers.get(e.pointerId);if(!before)return;
    const d0=distance();cancelPointers.set(e.pointerId,[e.clientX,e.clientY]);
    if(cancelPointers.size===2) {const d1=distance();if(d0>1&&d1>1)ajustarCampo(mirada,mirada.campo*d0/d1);render();}
    else {move((before[0]-e.clientX)*.005,(e.clientY-before[1])*.005);}
  };
  canvas.onlostpointercapture=canvas.onpointercancel=canvas.onpointerup=e=>cancelPointers.delete(e.pointerId);
  const resize=new ResizeObserver(render);resize.observe(el('tour'));
  canvas.addEventListener('webglcontextlost',()=>{close(); el('launch').disabled=true;el('tour-msg').textContent='El navegador liberó la vista 360°. Usa las fotos o recarga la página.';});
  function xrFrame(time,frame) {
    if(!session || frame.session!==session) return;
    session.requestAnimationFrame(xrFrame);
    const pose=frame.getViewerPose(space);
    if(!pose || !tex)return;
    gl.bindFramebuffer(gl.FRAMEBUFFER,layer.framebuffer);
    for(const view of pose.views){
      const v=layer.getViewport(view),p=view.projectionMatrix,m=view.transform.matrix;
      gl.viewport(v.x,v.y,v.width,v.height);
      // Rotation only. Translating inside a monoscopic panorama would distort the room.
      draw(1/p[0],1/p[5],p[8]/p[0],p[9]/p[5],[m[0],m[1],m[2],m[4],m[5],m[6],m[8],m[9],m[10]],rad(scenes[index].rumbo),0);
    }
  }
  el('vr').onclick=async()=>{
    if(session)return;
    let pending;
    try {
      pending=await navigator.xr.requestSession('immersive-vr');
      session=pending;
      pending.addEventListener('end',()=>{session=null;space=null;layer=null;render();});
      await gl.makeXRCompatible();
      layer=new XRWebGLLayer(pending,gl,{alpha:false,antialias:false,depth:false,stencil:false});
      pending.updateRenderState({baseLayer:layer});
      space=await pending.requestReferenceSpace('local');
      pending.addEventListener('select',()=>{if(scenes.length>1)open((index+1)%scenes.length).catch(()=>{});});
      pending.requestAnimationFrame(xrFrame);
    } catch {
      if(pending)await pending.end().catch(()=>{});
      session=null;el('tour-msg').textContent='No se pudo iniciar VR. Continúa con el recorrido en pantalla.';render();
    }
  };
  return {open,isOpen:()=>active};
}
