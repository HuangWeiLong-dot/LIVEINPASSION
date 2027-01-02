import { CARD_SIMPLEX_GLSL, CARD_FBM_GLSL, CARD_COLOR_FRONT_GLSL } from './echoesGalleryShaders.js';

const WIDTH=192,HEIGHT=256;
const VERT='attribute vec2 aPosition;varying vec2 vUv;void main(){vUv=aPosition*.5+.5;gl_Position=vec4(aPosition,0.,1.);}';
const FRAG='precision highp float; varying vec2 vUv; uniform vec2 uSize; uniform vec2 uEntry; uniform float uColor;'
  +CARD_SIMPLEX_GLSL+CARD_FBM_GLSL+CARD_COLOR_FRONT_GLSL
  +'void main(){gl_FragColor=vec4(1.,1.,1.,colorFront(uColor));}';

export function createGalleryColorReveal(){
  const mask=document.createElement('canvas');mask.width=WIDTH;mask.height=HEIGHT;
  const gl=mask.getContext('webgl',{alpha:true,premultipliedAlpha:false,preserveDrawingBuffer:true});
  let program,buffer,progressUniform,entryUniform;
  if(gl){
    const compile=(kind,source)=>{const shader=gl.createShader(kind);gl.shaderSource(shader,source);gl.compileShader(shader);
      if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(shader));return shader;};
    try{
      const vert=compile(gl.VERTEX_SHADER,VERT),frag=compile(gl.FRAGMENT_SHADER,FRAG);
      program=gl.createProgram();gl.attachShader(program,vert);gl.attachShader(program,frag);gl.linkProgram(program);
      gl.deleteShader(vert);gl.deleteShader(frag);
      if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program));
      gl.useProgram(program);
      buffer=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
      gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,1,-1,-1,1,1,1]),gl.STATIC_DRAW);
      const loc=gl.getAttribLocation(program,'aPosition');gl.enableVertexAttribArray(loc);gl.vertexAttribPointer(loc,2,gl.FLOAT,false,0,0);
      gl.uniform2f(gl.getUniformLocation(program,'uSize'),WIDTH,HEIGHT);
      progressUniform=gl.getUniformLocation(program,'uColor');entryUniform=gl.getUniformLocation(program,'uEntry');
      gl.viewport(0,0,WIDTH,HEIGHT);
    }catch(e){console.warn('Gallery colour mask:',e.message);program=null;}
  }
  const fallback=document.createElement('canvas');fallback.width=WIDTH;fallback.height=HEIGHT;
  const fallbackCtx=fallback.getContext('2d');
  function drawMask(progress,ux,uy){
    if(gl&&program){
      gl.uniform1f(progressUniform,progress);gl.uniform2f(entryUniform,ux,uy);
      gl.drawArrays(gl.TRIANGLE_STRIP,0,4);return mask;
    }
    const cx=ux*WIDTH,cy=(1-uy)*HEIGHT,reach=Math.hypot(Math.max(cx,WIDTH-cx),Math.max(cy,HEIGHT-cy));
    fallbackCtx.clearRect(0,0,WIDTH,HEIGHT);
    const radius=Math.max(1,reach*progress*1.45);
    const grad=fallbackCtx.createRadialGradient(cx,cy,radius*.65,cx,cy,radius);
    grad.addColorStop(0,'white');grad.addColorStop(1,'transparent');
    fallbackCtx.fillStyle=grad;fallbackCtx.fillRect(0,0,WIDTH,HEIGHT);return fallback;
  }
  return {
    draw(canvas,img,progress,ux,uy){
      if(!canvas||!img?.complete||!img.naturalWidth)return;
      if(canvas.width!==WIDTH)canvas.width=WIDTH;
      if(canvas.height!==HEIGHT)canvas.height=HEIGHT;
      const ctx=canvas.getContext('2d');
      ctx.clearRect(0,0,WIDTH,HEIGHT);
      if(progress<=.0005){canvas.style.visibility='hidden';return;}
      const scale=Math.max(WIDTH/img.naturalWidth,HEIGHT/img.naturalHeight);
      const w=img.naturalWidth*scale,h=img.naturalHeight*scale;
      ctx.drawImage(img,(WIDTH-w)/2,(HEIGHT-h)/2,w,h);
      if(progress<.9995){
        ctx.globalCompositeOperation='destination-in';
        ctx.drawImage(drawMask(progress,ux,uy),0,0);
        ctx.globalCompositeOperation='source-over';
      }
      canvas.style.visibility='visible';
      canvas.dataset.reveal=progress.toFixed(3);
    },
    dispose(){if(gl){if(buffer)gl.deleteBuffer(buffer);if(program)gl.deleteProgram(program);gl.getExtension('WEBGL_lose_context')?.loseContext();}}
  };
}
