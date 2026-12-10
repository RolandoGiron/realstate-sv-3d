"""Publica una foto esférica como JPG y prepara las piezas de campaña en este equipo."""
import argparse
import math
import re
import shutil
import subprocess
from tempfile import TemporaryDirectory
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageOps

FPS = 30
SECONDS = 10


class Camera:
    """Vista rectilínea que gira desde el centro de una foto equirectangular."""
    def __init__(self, pano, size, vertical_fov):
        w, h = size
        self.size = size
        self.pano = np.asarray(pano)
        ph, pw = self.pano.shape[:2]
        tangent = math.tan(math.radians(vertical_fov) / 2)
        xx, yy = np.meshgrid(
            (2 * (np.arange(w, dtype='f4') + .5) / w - 1) * (w / h) * tangent,
            (1 - 2 * (np.arange(h, dtype='f4') + .5) / h) * tangent,
        )
        self.x = (.5 + np.arctan2(xx, 1) / (2 * math.pi)) * pw - .5
        y = np.clip((.5 - np.arctan2(yy, np.sqrt(1 + xx * xx)) / math.pi) * ph - .5, 0, ph-1)
        self.y0 = y.astype('int32')
        self.y1 = np.minimum(self.y0 + 1, ph-1)
        self.fy = (y - self.y0).astype('f4')[:, :, None]

    def view(self, yaw):
        width = self.pano.shape[1]
        u = (self.x + yaw / 360 * width) % width
        x0 = u.astype('int32') % width
        x1 = (x0 + 1) % width
        fx = (u - np.floor(u))[:, :, None]
        top = self.pano[self.y0, x0] * (1-fx) + self.pano[self.y0, x1] * fx
        bottom = self.pano[self.y1, x0] * (1-fx) + self.pano[self.y1, x1] * fx
        return Image.fromarray((top * (1-self.fy) + bottom * self.fy).astype('uint8'))


def font(size, serif=False, bold=False):
    options = (['georgia.ttf', 'DejaVuSerif.ttf', 'LiberationSerif-Regular.ttf'] if serif else
               ['seguisb.ttf', 'DejaVuSans-Bold.ttf', 'LiberationSans-Bold.ttf'] if bold else
               ['segoeui.ttf', 'DejaVuSans.ttf', 'LiberationSans-Regular.ttf'])
    for opt in options:
        for folder in (Path('.'), Path('C:/Windows/Fonts'), Path('/usr/share/fonts/truetype/dejavu'), Path('/usr/share/fonts/truetype/liberation2')):
            try:
                return ImageFont.truetype(str(folder / opt), size)
            except OSError:
                pass
    return ImageFont.load_default(size=size)


def fit(draw, text, width, size, serif=False, bold=False, max_lines=2):
    for points in range(size, 11, -2):
        face = font(points, serif, bold)
        lines = ['']
        for word in text.split():
            phrase = (lines[-1] + ' ' + word).strip()
            if lines[-1] and draw.textlength(phrase, font=face) > width:
                lines.append(word)
            else:
                lines[-1] = phrase
        if len(lines) <= max_lines and all(draw.textlength(line, font=face) <= width for line in lines):
            return lines, face, points
    raise ValueError('Acorta el título o el dominio para que quepa en la pieza.')


def overlay(size, title, demo, domain='', end=False, horizontal=False):
    w, h = size
    margin = int(w * .075)
    width = w - margin * 2
    alpha = np.clip((np.linspace(0, 1, h) - .37) / .6, 0, 1) ** .85
    gradient = Image.new('RGBA', size, (10, 30, 22, 0))
    gradient.putalpha(Image.fromarray((alpha * 230).astype('uint8').reshape(h, 1)).resize(size))
    draw = ImageDraw.Draw(gradient)
    small = font(round(w * (.019 if horizontal else .031)), bold=True)
    brand = 'CASA DE MUESTRA' if demo else 'CASA EN VENTA'
    by = int(h * (.09 if horizontal else .15))
    box = draw.textbbox((0, 0), brand, font=small, anchor='lt')
    pad = int(w * .014)
    draw.rounded_rectangle((margin-pad, by-pad, margin+box[2]+pad, by+box[3]+pad), radius=pad, fill=(28,52,42,242))
    draw.text((margin, by), brand, fill=(245,248,228), font=small, anchor='lt')
    heading = 'Ven a conocerla' if end else title
    lines, face, points = fit(draw, heading, width, round(w*(.075 if horizontal else .096)), serif=True)
    text_bottom = int(h * (.76 if horizontal else .70))
    y = text_bottom - len(lines) * int(points*1.16)
    for line in lines:
        draw.text((margin,y), line, fill=(255,253,239), font=face, anchor='lt')
        y += int(points*1.16)
    cta = ('Abre ' + domain) if end and domain else ('Agenda tu visita' if end else 'Abre el recorrido 360°')
    lines, face, points = fit(draw, cta, width, round(w * (.027 if horizontal else .043)), bold=True)
    for i,line in enumerate(lines):
        draw.text((margin,text_bottom+pad+i*int(points*1.15)),line,fill=(226,242,163),font=face,anchor='lt')
    return gradient


class Sphere:
    """Proyecta los rayos de una cámara contra una esfera y la texturiza con la captura."""
    def __init__(self, pano, size):
        w,h=size
        self.size=size
        self.texture=np.asarray(pano)
        yy,xx=np.mgrid[0:h,0:w].astype('f4')
        cx,cy=w*.50,h*.45
        radius=min(w*.35,h*.29)
        # Cámara ortográfica. La superficie visible cumple x²+y²+z²=1.
        nx=(xx+.5-cx)/radius
        ny=(cy-yy-.5)/radius
        rr=nx*nx+ny*ny
        self.mask=rr<=1
        nz=np.sqrt(np.maximum(0,1-rr))
        self.u=.5+np.arctan2(nx[self.mask],nz[self.mask])/(2*math.pi)
        self.v=np.clip(.5-np.arcsin(ny[self.mask])/math.pi,0,1)
        light=np.maximum(0,(-.35*nx+.60*ny+.72*nz)[self.mask])
        self.shade=(.70+.31*light[:,None])
        rim=(1-nz[self.mask])**5
        self.reflection=(np.maximum(0,(-.26*nx+.30*ny+.916*nz)[self.mask])**58*21+rim*15)[:,None]
        highlight=np.exp(-((xx/w-.33)/.68)**2-((yy/h-.30)/.68)**2)
        self.studio=np.stack([33+25*highlight,55+28*highlight,50+19*highlight],axis=-1)
        shadow=np.exp(-((xx-cx-radius*.12)/(radius*.90))**2-((yy-cy-radius*1.09)/(radius*.14))**2)
        self.studio *= 1-.49*shadow[:,:,None]
        self.studio=self.studio.astype('uint8')

    def view(self,yaw):
        h,w=self.texture.shape[:2]
        source=self.texture[(self.v*(h-1)).astype(int),(((self.u+yaw/360)%1)*(w-1)).astype(int)]
        rgb=self.studio.copy()
        rgb[self.mask]=np.clip(source*self.shade+self.reflection,0,255).astype('uint8')
        return Image.fromarray(rgb)


def sphere_type(size, title, demo):
    w,h=size
    empty=Image.new('RGBA',size,(0,0,0,0))
    d=ImageDraw.Draw(empty)
    x=int(w*.075)
    notice='CASA DE MUESTRA' if demo else 'CASA EN VENTA'
    d.text((x,int(h*.15)),notice,font=font(round(w*.033),bold=True),fill=(227,239,166),anchor='lt')
    lines,face,pts=fit(d,title,int(w*.85),round(w*.071),serif=True)
    baseline=int(h*(.745 if h/w>1.5 else .855))
    for i,line in enumerate(lines):
        d.text((x,baseline-(len(lines)-i)*int(pts*1.14)),line,font=face,fill=(255,253,235),anchor='lt')
    d.text((x,baseline+int(w*.008)),'Abre el recorrido 360°',font=font(int(w*.037),bold=True),fill=(227,239,166),anchor='lt')
    return empty


def video_frames(pano, title, demo, yaw, domain):
    size = (720, 1280)
    cam = Camera(pano, size, 80)
    intro = overlay(size, title, demo)
    outro = overlay(size, title, demo, domain, end=True)
    sphere = Sphere(pano,size)
    sphere_labels = sphere_type(size,title,demo)
    for i in range(FPS * SECONDS):
        t = i / (FPS * SECONDS - 1)
        if t < .20:
            orb=Image.alpha_composite(sphere.view(yaw-26+34*t/.20).convert('RGBA'),sphere_labels).convert('RGB')
            if t < .16:
                yield orb
                continue
        ease = t*t*(3 - 2*t)
        background = cam.view(yaw-26+54*ease).convert('RGBA')
        mix = max(0.0,min(1.0,(t-.62)/.08))
        layer = intro if mix==0 else outro if mix==1 else Image.blend(intro,outro,mix)
        view=Image.alpha_composite(background,layer).convert('RGB')
        yield Image.blend(orb,view,(t-.16)/.04) if t < .20 else view


def write_video_ffmpeg(frames, target, executable):
    # FFmpeg is needed only on the editing computer.
    cmd = [executable,'-hide_banner','-loglevel','error','-y','-f','rawvideo','-pix_fmt','rgb24',
           '-s','720x1280','-r',str(FPS),'-i','pipe:0','-an','-c:v','libx264','-crf','20',
           '-pix_fmt','yuv420p','-movflags','+faststart',str(target)]
    with subprocess.Popen(cmd, stdin=subprocess.PIPE) as child:
        try:
            for frame in frames:
                child.stdin.write(frame.tobytes())
        finally:
            child.stdin.close()
        if child.wait():
            raise RuntimeError('FFmpeg no completó el video.')


def prepare(args):
    if not re.fullmatch(r'[a-z0-9_-]{1,60}', args.ambiente):
        raise ValueError('Usa un identificador de ambiente corto, sin espacios ni acentos.')
    if args.ambiente in ['portada','compartir'] or args.ambiente.endswith('-vista'):
        raise ValueError('Usa otro identificador para evitar un nombre de salida reservado.')
    with Image.open(args.panorama) as original:
        upright = ImageOps.exif_transpose(original)
        if abs(upright.width/upright.height - 2) > .025 or upright.width < 1000:
            raise ValueError('Exporta una esfera completa de 360° × 180° en proporción 2:1 y con al menos 1000 px de ancho.')
        upright.thumbnail((4096,2048), Image.Resampling.LANCZOS)
        pano = upright.convert('RGB')
    mode = 'muestra' if args.muestra else 'propia'
    media = args.media or Path('media',mode)
    kit = args.campana or Path('campana',mode)
    if args.panorama.resolve().parent in (media.resolve(),kit.resolve()):
        raise ValueError('Coloca la toma original en una carpeta distinta de las salidas para conservarla.')
    media.mkdir(parents=True, exist_ok=True)
    pano.save(media/(args.ambiente+'.jpg'),quality=89,optimize=True)
    cover = Camera(pano,(1600,900),72).view(args.rumbo)
    cover.save(media/(args.ambiente+'-vista.jpg'),quality=87,optimize=True)
    if args.solo_ambiente:
        return
    kit.mkdir(parents=True,exist_ok=True)
    cover.save(media/'portada.jpg',quality=87,optimize=True)
    for size, path, is_wide in [((1200,630),media/'compartir.jpg',True),((1080,1920),kit/'historia.jpg',False)]:
        base=Camera(pano,size,76).view(args.rumbo).convert('RGBA')
        piece=Image.alpha_composite(base,overlay(size,args.titulo,args.muestra,horizontal=is_wide))
        piece.convert('RGB').save(path,quality=87,optimize=True)
    size=(1080,1350)
    orb=Sphere(pano,size).view(args.rumbo).convert('RGBA')
    Image.alpha_composite(orb,sphere_type(size,args.titulo,args.muestra)).convert('RGB').save(kit/'esfera-3d.jpg',quality=90,optimize=True)
    if args.video:
        player=args.ffmpeg or shutil.which('ffmpeg')
        if not player:
            raise ValueError('Las imágenes están listas. Para generar el MP4, instala FFmpeg con libx264 y repite con --video.')
        with TemporaryDirectory(dir=kit) as staging:
            output=Path(staging,'recorrido.mp4')
            write_video_ffmpeg(video_frames(pano,args.titulo,args.muestra,args.rumbo,args.dominio),output,player)
            output.replace(kit/'recorrido.mp4')


if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('panorama',type=Path)
    p.add_argument('--ambiente',default='sala')
    p.add_argument('--titulo',default='Recorre la casa',help='Título breve para las redes')
    p.add_argument('--rumbo',type=float,default=0,help='Ángulo horizontal en grados respecto al centro del JPG')
    p.add_argument('--dominio',default='',help='Dominio corto para el final del video')
    p.add_argument('--video',action='store_true')
    p.add_argument('--solo-ambiente',action='store_true',help='Añade una parada sin reemplazar la portada ni las piezas de campaña')
    p.add_argument('--muestra',action='store_true',help='Marca el material de demostración')
    p.add_argument('--media',type=Path)
    p.add_argument('--campana',type=Path)
    p.add_argument('--ffmpeg')
    try:
        prepare(p.parse_args())
    except (ValueError,OSError,RuntimeError) as error:
        p.exit(1,str(error)+'\n')
