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
  const viewUp=new T.Vector3(),lens=new T.Vector2(),inverse=new T.Quaternion();
  const focus={value:0};
  const film=new T.ShaderMaterial({
    depthTest:false,depthWrite:false,
    uniforms:{
      upView:{value:viewUp},cameraWorld:{value:camera.matrixWorld},lens:{value:lens},focus,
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
      uniform vec3 light,upView;
      uniform vec2 lens;
      uniform mat4 cameraWorld;
      uniform float focus;
      float hash(vec2 p){
        vec3 q=fract(p.xyx*vec3(.1031,.103,.0973));
        q+=dot(q,q.yzx+33.33);
        return fract((q.x+q.y)*q.z);
      }
      float field(vec2 p){
        vec2 i=floor(p),u=fract(p);
        u=u*u*(3.-2.*u);
        return mix(mix(hash(i),hash(i+vec2(1,0)),u.x),
                   mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),u.x),u.y);
      }
      float dist(vec2 p){
        return clip.x*clip.y/(clip.y-texture2D(depthMap,p).r*(clip.y-clip.x));
      }
      // Sparse rainwater on the asphalt. Trace only shallow road pixels,
      // never the café floor or a character. Reproject the reflected hit
      // from this frame's HDR image, without re-rendering the world.
      vec3 roadReflection(vec3 c,float d,float seed){
        if(d>20.||d<.9)return c;
        vec3 ray=vec3((v*2.-1.)*lens,-1.);
        vec3 world=(cameraWorld*vec4(ray*d,1.)).xyz;
        if(abs(world.y+.015)>.003+.00018*d*d)return c;
        if(world.x<24.||world.x>104.||world.z<0.||world.z>44.)return c;
        vec2 uv=world.xz*vec2(.94,1.32);
        float wet=field(uv*.65)*.64+field(uv*2.8)*.23+field(uv*8.)*.13;
        float cover=smoothstep(.53,.61,wet)*(1.-smoothstep(12.,20.,d));
        if(cover<.01)return c;
        vec3 reflected=reflect(ray,upView);
        vec2 ripple=vec2(field(uv*19.),field(uv*vec2(3.,52.)))-.5;
        vec3 result=c*.61+vec3(.018,.029,.037);
        float previous=0.;
        for(int k=0;k<14;k++){
          float t=(float(k)+.5+seed*.33);
          float travel=.065*t*t+.13*t;
          vec3 probe=ray*d+reflected*travel;
          if(probe.z>=-.1)break;
          vec2 q=.5-.5*probe.xy/(probe.z*lens);
          if(any(lessThan(q,vec2(0)))||any(greaterThan(q,vec2(1))))break;
          float gap=-probe.z-dist(q);
          if(gap>0.){
            if(gap>1.6+travel*.15)break;
            float stepSize=(travel-previous)*.5;
            for(int j=0;j<4;j++){
              if(gap>0.)travel-=stepSize;else travel+=stepSize;
              probe=ray*d+reflected*travel;
              q=.5-.5*probe.xy/(probe.z*lens);
              gap=-probe.z-dist(q);
              stepSize*=.5;
            }
            float weight=.22+.36*pow(1.-abs(dot(normalize(ray),upView)),3.);
            result+=min(texture2D(beauty,q+ripple*vec2(.001,.004)).rgb,vec3(2.))*weight;
            break;
          }
          previous=travel;
        }
        return mix(c,result,cover);
      }
      void main(){
        vec3 src=texture2D(beauty,v).rgb;
        float d=dist(v);
        float ao=0.;
        vec3 bloom=vec3(0.);
        float seed=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711,.005837))));
        float blur=focus*smoothstep(.82,2.7,d);
        vec3 soft=src;
        float scale=clamp(110./d,4.,29.);
        for(int i=0;i<10;i++){
          float t=(float(i)+seed)*.1;
          float phi=t*23.999;
          vec2 off=vec2(cos(phi),sin(phi))*pixel;
          if(blur>.01)soft+=texture2D(beauty,v+off*(blur*9.*sqrt(t))).rgb;
          float gap=d-dist(v+off*(2.+scale*t));
          ao+=smoothstep(.015,.14,gap)*(1.-smoothstep(.14,.78,gap));
          vec3 b=texture2D(beauty,v+off*(1.+20.*t*t)).rgb;
          bloom+=min(max(b-1.,0.),vec3(4.));
        }
        if(blur>.01)src=mix(src,soft/11.,blur);
        vec3 c=roadReflection(src,d,seed)*(1.-.053*ao)+bloom*.024;
        vec2 delta=(light.xy-v);
        float haze=0.;
        if(light.z>0.){
          for(int j=0;j<10;j++){
            float r=.024*(float(j)+seed);
            float z=dist(v+delta*r);
            haze+=smoothstep(11.,45.,z);
          }
          float radial=length(delta*vec2(lens.x/lens.y,1.));
          c+=vec3(1.,.68,.33)*haze*.056*exp(-radial*3.25)*smoothstep(.8,8.,d);
          c+=vec3(1.,.78,.5)*smoothstep(15.,50.,d)*.78*exp(-radial*15.);

        }
        // Warm sunlit concrete and cooler open shadows.
        float l=dot(c,vec3(.2126,.7152,.0722));
        c=mix(vec3(l),c,1.10);
        c*=mix(vec3(.87,1.,1.11),vec3(1.11,1.025,.92),smoothstep(.025,.55,l));
        c=max(c,vec3(0.))+vec3(.0015,.004,.005);
        gl_FragColor=vec4(c,1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        gl_FragColor.rgb+=(seed-.5)*.009;
      }`
  });
  const plane=new T.PlaneGeometry(2,2);
  screen.add(new T.Mesh(plane,film));
  return {
    compile(scene:T.Scene){
      // Match the linear HDR target used during play. Compiling against the
      // canvas would generate a second, unused set of tone-mapped programs.
      renderer.setRenderTarget(target);
      let world;
      try{world=renderer.compileAsync(scene,camera);}
      finally{renderer.setRenderTarget(null);}
      return Promise.all([world,renderer.compileAsync(screen,eye)]);
    },
    draw(scene:T.Scene,direction:T.Vector3,aperture:number){
      renderer.getDrawingBufferSize(resolution);
      target.setSize(resolution.x,resolution.y);
      resolution.set(1/resolution.x,1/resolution.y);
      focus.value=aperture;
      inverse.copy(camera.quaternion).invert();
      viewUp.set(0,1,0).applyQuaternion(inverse);
      lens.set(1/camera.projectionMatrix.elements[0],1/camera.projectionMatrix.elements[5]);
      sun.copy(direction).applyQuaternion(inverse);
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
