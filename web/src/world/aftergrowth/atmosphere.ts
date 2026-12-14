import * as T from 'three';

// One full-screen pass. Reconstruct distances from the same depth buffer
// used for the street, so the light halos stop at nearby silhouettes.
export function atmosphere(renderer:T.WebGLRenderer,camera:T.PerspectiveCamera){
  const high=renderer.extensions.has('EXT_color_buffer_float')&&!matchMedia('(pointer:coarse)').matches;
  if(!high)return null;
  const target=new T.WebGLRenderTarget(1,1,{
    type:T.HalfFloatType,samples:2,depthTexture:new T.DepthTexture(1,1)
  });
  const screen=new T.Scene(),eye=new T.OrthographicCamera(-1,1,1,-1,0,1);
  const resolution=new T.Vector2();
  const sun=new T.Vector3();
  const film=new T.ShaderMaterial({
    depthTest:false,depthWrite:false,
    uniforms:{
      beauty:{value:target.texture},depthMap:{value:target.depthTexture},
      pixel:{value:resolution},light:{value:sun},
      clip:{value:new T.Vector2(camera.near,camera.far)}
    },
    vertexShader:`varying vec2 v;
      void main(){v=uv;gl_Position=vec4(position.xy,0.,1.);}`,
    fragmentShader:`
      varying vec2 v;
      uniform sampler2D beauty,depthMap;
      uniform vec2 pixel,clip;
      uniform vec3 light;
      float dist(vec2 p){
        return clip.x*clip.y/(clip.y-texture2D(depthMap,p).r*(clip.y-clip.x));
      }
      void main(){
        vec3 src=texture2D(beauty,v).rgb;
        float d=dist(v);
        float ao=0.;
        vec3 bloom=vec3(0.);
        float seed=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711,.005837))));
        float scale=clamp(110./d,4.,29.);
        for(int i=0;i<10;i++){
          float t=(float(i)+seed)*.1;
          float phi=t*23.999;
          vec2 off=vec2(cos(phi),sin(phi))*pixel;
          float gap=d-dist(v+off*(2.+scale*t));
          ao+=smoothstep(.015,.14,gap)*(1.-smoothstep(.14,.78,gap));
          vec3 b=texture2D(beauty,v+off*(1.+20.*t*t)).rgb;
          bloom+=min(max(b-1.,0.),vec3(4.));
        }
        vec3 c=src*(1.-.046*ao)+bloom*.019;
        vec2 delta=(light.xy-v);
        float haze=0.;
        if(light.z>0.){
          for(int j=0;j<10;j++){
            float r=.024*(float(j)+seed);
            float z=dist(v+delta*r);
            haze+=smoothstep(11.,45.,z);
          }
          c+=vec3(1.,.73,.38)*haze*.045*exp(-length(delta)*4.)*smoothstep(.8,8.,d);
        }
        c=mix(c,vec3(dot(c,vec3(.22,.7,.08))),.095);
        c=c*vec3(1.035,1.022,.97)+vec3(.001,.004,.005);
        gl_FragColor=vec4(c,1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        gl_FragColor.rgb+=(seed-.5)*.009;
      }`
  });
  const plane=new T.PlaneGeometry(2,2);
  screen.add(new T.Mesh(plane,film));
  return {
    draw(scene:T.Scene,direction:T.Vector3){
      renderer.getDrawingBufferSize(resolution);
      target.setSize(resolution.x,resolution.y);
      resolution.set(1/resolution.x,1/resolution.y);
      sun.copy(direction).applyQuaternion(camera.quaternion.clone().invert());
      const front=-sun.z;
      sun.applyMatrix4(camera.projectionMatrix);
      sun.set(.5+.5*sun.x,.5+.5*sun.y,front);
      renderer.setRenderTarget(target);
      renderer.render(scene,camera);
      renderer.setRenderTarget(null);
      renderer.render(screen,eye);
    },
    dispose(){target.dispose();film.dispose();plane.dispose();}
  };
}
