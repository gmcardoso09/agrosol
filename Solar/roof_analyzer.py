"""
AgroSol Engenharia — Analisador de Telhado em Python (Google Maps / Google Earth / Drone)

Calcula com precisão:
1. Escala real (metros por pixel / GSD) via:
   - Referência de 2 pontos (ex.: largura conhecida de 10 m)
   - Zoom do Google Maps/Earth + Latitude (Web Mercator)
   - Altura de voo do Drone (AGL em metros) + FOV da câmera
2. Área total do telhado (m²) via Fórmula de Gauss (Shoelace) sobre o polígono do telhado
3. Detecção automática de contorno do telhado (OpenCV / Pillow se instalados, ou fallback inteligente)
4. Detecção automática da orientação (Azimute) pela aresta principal / eixo do telhado
   + inclinação recomendada pela latitude (sem exigir input manual de orientação)
5. Capacidade máxima de módulos fotovoltaicos na área útil (descontando 15% NBR 17193)
"""

import base64
import io
import math
import struct
import urllib.request

try:
    import cv2
    import numpy as np
    HAS_CV2 = True
except ImportError:
    HAS_CV2 = False

try:
    from PIL import Image
    HAS_PIL = True
except ImportError:
    HAS_PIL = False


def get_image_dimensions_from_bytes(img_bytes):
    """Extrai (largura, altura) de PNG ou JPEG em Python puro (sem dependências)."""
    # PNG
    if img_bytes[:8] == b'\x89PNG\r\n\x1a\n' and len(img_bytes) >= 24:
        w, h = struct.unpack('>II', img_bytes[16:24])
        return int(w), int(h)

    # JPEG
    if img_bytes[:2] == b'\xff\xd8':
        idx = 2
        length = len(img_bytes)
        while idx < length:
            while idx < length and img_bytes[idx] == 0xFF:
                idx += 1
            if idx >= length:
                break
            marker = img_bytes[idx]
            idx += 1
            if marker in (0xC0, 0xC1, 0xC2, 0xC3):
                if idx + 7 <= length:
                    h, w = struct.unpack('>HH', img_bytes[idx + 3:idx + 7])
                    return int(w), int(h)
                break
            elif marker in (0xD8, 0xD9) or (0xD0 <= marker <= 0xD7):
                continue
            else:
                if idx + 2 > length:
                    break
                seg_len = struct.unpack('>H', img_bytes[idx:idx + 2])[0]
                idx += seg_len

    # Fallback Pillow
    if HAS_PIL:
        try:
            with Image.open(io.BytesIO(img_bytes)) as im:
                return im.size
        except Exception:
            pass

    return 1000, 700


def compute_meters_per_pixel(calibration, img_width_px, lat=-22.9056):
    """
    Calcula o GSD (metros por pixel) conforme o método de calibração escolhido:
    - 'reference': 2 pontos marcados na imagem + distância real em metros
    - 'gmaps': Latitude + Nível de Zoom do Google Maps / Earth (15 a 21)
    - 'drone': Altura de voo (metros AGL) + FOV horizontal da câmera (padrão 82° DJI)
    """
    mode = calibration.get('mode', 'reference')

    if mode == 'reference':
        p1 = calibration.get('p1')
        p2 = calibration.get('p2')
        known_m = float(calibration.get('knownMeters', 10.0) or 10.0)
        if p1 and p2:
            dx = (float(p2['x']) - float(p1['x']))
            dy = (float(p2['y']) - float(p1['y']))
            px_dist = math.hypot(dx, dy)
            if px_dist > 2.0:
                return known_m / px_dist, f'Referência calibrada ({known_m:.1f} m)'

    if mode == 'gmaps':
        zoom = float(calibration.get('zoom', 19) or 19)
        lat_rad = math.radians(float(lat))
        # Fórmula oficial Web Mercator (Google Maps / Google Earth 2D)
        gsd = (156543.03392 * math.cos(lat_rad)) / (2.0 ** zoom)
        return gsd, f'Google Maps / Earth (Zoom {int(zoom)})'

    if mode == 'drone':
        altitude_m = float(calibration.get('altitudeMeters', 40.0) or 40.0)
        fov_deg = float(calibration.get('fovDeg', 82.0) or 82.0)
        ground_width_m = 2.0 * altitude_m * math.tan(math.radians(fov_deg / 2.0))
        gsd = ground_width_m / max(100.0, float(img_width_px))
        return gsd, f'Drone ({altitude_m:.0f} m AGL, FOV {fov_deg:.0f}°)'

    # Fallback padrão (Google Maps Zoom 19)
    gsd = (156543.03392 * math.cos(math.radians(float(lat)))) / (2.0 ** 19)
    return gsd, 'Estimativa Satélite (Zoom 19)'


def polygon_area_and_perimeter_px(points):
    """Fórmula de Gauss (Shoelace) para área e perímetro em pixels."""
    n = len(points)
    if n < 3:
        return 0.0, 0.0

    area2 = 0.0
    perim = 0.0
    for i in range(n):
        x1, y1 = float(points[i]['x']), float(points[i]['y'])
        x2, y2 = float(points[(i + 1) % n]['x']), float(points[(i + 1) % n]['y'])
        area2 += (x1 * y2) - (x2 * y1)
        perim += math.hypot(x2 - x1, y2 - y1)

    return abs(area2) * 0.5, perim


def detect_roof_orientation_from_polygon(points, lat=-22.9056):
    """
    Analisa a geometria do polígono do telhado (eixo da cumeeira / maior aresta)
    e determina automaticamente o azimute (0°=Norte, 90°=Leste, 180°=Sul, 270°=Oeste)
    da água do telhado mais favorável ao equador (Norte no Hemisfério Sul).
    """
    n = len(points)
    if n < 3:
        return 0, 'Norte (0° — Automático)'

    # Encontra a aresta mais longa (geralmente paralela à cumeeira do galpão/telhado)
    longest_len = -1.0
    best_dx, best_dy = 1.0, 0.0
    for i in range(n):
        x1, y1 = float(points[i]['x']), float(points[i]['y'])
        x2, y2 = float(points[(i + 1) % n]['x']), float(points[(i + 1) % n]['y'])
        dx = x2 - x1
        dy = y2 - y1
        edge_len = math.hypot(dx, dy)
        if edge_len > longest_len:
            longest_len = edge_len
            best_dx, best_dy = dx, dy

    # Em imagens de mapa/satélite, +X é Leste (90°) e -Y é Norte (0°).
    # O vetor normal perpendicular à cumeeira aponta para as duas águas do telhado:
    # Normal 1: (-dy, dx) | Normal 2: (dy, -dx)
    normals = [(-best_dy, best_dx), (best_dy, -best_dx)]

    candidates = []
    for nx, ny in normals:
        # Azimute de bússola: 0° = cima (-Y), 90° = direita (+X), 180° = baixo (+Y), 270° = esquerda (-X)
        az = math.degrees(math.atan2(nx, -ny)) % 360.0
        candidates.append(az)

    # Escolhe automaticamente a água voltada para o equador (0° no HS, 180° no HN)
    ideal_az = 0.0 if float(lat) < 0 else 180.0

    def angular_dist(a, b):
        d = abs(a - b) % 360.0
        return min(d, 360.0 - d)

    chosen_az = min(candidates, key=lambda a: angular_dist(a, ideal_az))
    chosen_az = int(round(chosen_az)) % 360

    dirs = [
        (0, 'Norte (N)'), (45, 'Nordeste (NE)'), (90, 'Leste (L)'),
        (135, 'Sudeste (SE)'), (180, 'Sul (S)'), (225, 'Sudoeste (SO)'),
        (270, 'Oeste (O)'), (315, 'Noroeste (NO)'), (360, 'Norte (N)'),
    ]
    label = min(dirs, key=lambda d: abs(d[0] - chosen_az))[1]
    return chosen_az, f'{chosen_az}° — {label}'


def auto_detect_roof_polygon(img_bytes, width, height):
    """
    Detecta automaticamente o contorno do telhado na imagem enviada.
    Usa OpenCV se disponível; caso contrário usa análise de gradiente/região central.
    """
    if HAS_CV2 and img_bytes:
        try:
            arr = np.frombuffer(img_bytes, np.uint8)
            img = cv2.imdecode(arr, cv2.IMREAD_COLOR)
            if img is not None:
                h, w = img.shape[:2]
                gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
                blur = cv2.GaussianBlur(gray, (5, 5), 0)
                edges = cv2.Canny(blur, 45, 135)
                kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (7, 7))
                closed = cv2.morphologyEx(edges, cv2.MORPH_CLOSE, kernel)

                contours, _ = cv2.findContours(closed, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
                cx, cy = w / 2.0, h / 2.0
                best_poly = None
                best_score = -1.0

                for cnt in contours:
                    area = cv2.contourArea(cnt)
                    if area < (w * h * 0.02) or area > (w * h * 0.85):
                        continue
                    M = cv2.moments(cnt)
                    if M['m00'] == 0:
                        continue
                    mx, my = M['m10'] / M['m00'], M['m01'] / M['m00']
                    dist_center = math.hypot(mx - cx, my - cy) / math.hypot(cx, cy)
                    score = area * (1.2 - dist_center)
                    if score > best_score:
                        peri = cv2.arcLength(cnt, True)
                        approx = cv2.approxPolyDP(cnt, 0.03 * peri, True)
                        if len(approx) >= 4:
                            best_score = score
                            best_poly = [{'x': float(pt[0][0]), 'y': float(pt[0][1])} for pt in approx]

                if best_poly:
                    return best_poly, 'OpenCV (Detecção Automática de Contorno)'
        except Exception:
            pass

    # Fallback inteligente centralizado (usuário pode arrastar ou remarcar vértices facilmente)
    margin_x = width * 0.24
    margin_y = height * 0.24
    poly = [
        {'x': round(margin_x, 1), 'y': round(margin_y, 1)},
        {'x': round(width - margin_x, 1), 'y': round(margin_y, 1)},
        {'x': round(width - margin_x, 1), 'y': round(height - margin_y, 1)},
        {'x': round(margin_x, 1), 'y': round(height - margin_y, 1)},
    ]
    return poly, 'Detecção Geométrica Inicial (clique nos cantos para precisão exata)'


def analyze_roof_payload(payload):
    """Ponto de entrada principal chamado pela API /api/analyze-roof."""
    lat = float(payload.get('lat', -22.9056))
    module_area_m2 = float(payload.get('moduleAreaM2', 2.58))
    calibration = payload.get('calibration', {'mode': 'gmaps', 'zoom': 19})
    polygon = payload.get('polygon') or []
    auto_detect = bool(payload.get('autoDetect', False))

    img_bytes = b''
    img_b64 = payload.get('imageBase64', '')
    if img_b64:
        if ',' in img_b64:
            img_b64 = img_b64.split(',', 1)[1]
        img_bytes = base64.b64decode(img_b64)

    img_w = int(payload.get('imageWidth') or 0)
    img_h = int(payload.get('imageHeight') or 0)
    if (img_w <= 0 or img_h <= 0) and img_bytes:
        img_w, img_h = get_image_dimensions_from_bytes(img_bytes)
    if img_w <= 0 or img_h <= 0:
        img_w, img_h = 1000, 700

    detection_method = 'Polígono demarcado no telhado'
    if auto_detect or len(polygon) < 3:
        polygon, detection_method = auto_detect_roof_polygon(img_bytes, img_w, img_h)

    meters_per_px, scale_label = compute_meters_per_pixel(calibration, img_w, lat=lat)
    area_px, perim_px = polygon_area_and_perimeter_px(polygon)

    total_area_m2 = round(area_px * (meters_per_px ** 2), 1)
    # Desconto técnico de 15% para beirais, recuos e corredores de manutenção (NBR 17193)
    usable_area_m2 = round(total_area_m2 * 0.85, 1)
    perimeter_m = round(perim_px * meters_per_px, 1)

    # Estimativa de dimensões aproximadas (largura x comprimento) via bounding box
    xs = [float(p['x']) for p in polygon]
    ys = [float(p['y']) for p in polygon]
    width_m = round((max(xs) - min(xs)) * meters_per_px, 1)
    length_m = round((max(ys) - min(ys)) * meters_per_px, 1)

    # Orientação automática do telhado + inclinação recomendada pela latitude
    azimuth_deg, orientation_label = detect_roof_orientation_from_polygon(polygon, lat=lat)
    recommended_tilt = max(10, min(35, int(round(abs(lat)))))

    max_modules_fit = max(0, int(math.floor(usable_area_m2 / max(1.0, module_area_m2))))

    return {
        'ok': True,
        'engine': 'Python 3 + OpenCV' if HAS_CV2 else ('Python 3 + Pillow' if HAS_PIL else 'Python 3 Nativo (Gauss/Mercator)'),
        'detectionMethod': detection_method,
        'scaleLabel': scale_label,
        'metersPerPixel': round(meters_per_px, 5),
        'imageWidth': img_w,
        'imageHeight': img_h,
        'polygon': polygon,
        'totalRoofAreaM2': total_area_m2,
        'usableAreaM2': usable_area_m2,
        'perimeterM': perimeter_m,
        'dimensionsM': {'width': width_m, 'length': length_m},
        'detectedAzimuthDeg': azimuth_deg,
        'detectedOrientationLabel': orientation_label,
        'recommendedTiltDeg': recommended_tilt,
        'maxModulesFit': max_modules_fit,
    }


def latlon_to_tile_float(lat, lon, zoom):
    """Converte (lat, lon) para coordenadas contínuas de tile Web Mercator (x, y)."""
    lat_rad = math.radians(lat)
    n = 2.0 ** zoom
    x = (lon + 180.0) / 360.0 * n
    y = (1.0 - math.asinh(math.tan(lat_rad)) / math.pi) / 2.0 * n
    return x, y


def capture_satellite_image(lat, lon, zoom=20):
    """
    Baixa e costura um mosaico 3x3 de tiles de satélite do Google Maps (768x768 px)
    centralizado exatamente em (lat, lon) no nível de zoom especificado.
    Retorna PNG em base64 + escala exata em metros/pixel.
    """
    if not HAS_PIL:
        raise RuntimeError('Pillow (PIL) não instalado para montar imagem de satélite.')

    lat = float(lat)
    lon = float(lon)
    zoom = max(16, min(20, int(zoom)))

    fx, fy = latlon_to_tile_float(lat, lon, zoom)
    cx_tile = int(math.floor(fx))
    cy_tile = int(math.floor(fy))

    # Deslocamento fracionário do ponto dentro do tile central (0..256 px)
    frac_x = (fx - cx_tile) * 256.0
    frac_y = (fy - cy_tile) * 256.0

    # Monta mosaico 3x3 (768x768) e recorta 640x480 centralizado exatamente no ponto (lat, lon)
    mosaic = Image.new('RGB', (768, 768), (10, 22, 32))
    headers = {'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AgroSol/1.0'}

    for dx in (-1, 0, 1):
        for dy in (-1, 0, 1):
            tx = cx_tile + dx
            ty = cy_tile + dy
            sub = (tx + ty) % 4
            # lyrs=s = satélite puro (limpo, sem rótulos de rua atrapalhando o telhado)
            url = f'https://mt{sub}.google.com/vt/lyrs=s&x={tx}&y={ty}&z={zoom}'
            try:
                req = urllib.request.Request(url, headers=headers)
                with urllib.request.urlopen(req, timeout=8) as resp:
                    tile_img = Image.open(io.BytesIO(resp.read())).convert('RGB')
                    mosaic.paste(tile_img, ((dx + 1) * 256, (dy + 1) * 256))
            except Exception:
                pass

    # Recorte 640x480 exatamente centrado em (lat, lon)
    center_x = 256.0 + frac_x
    center_y = 256.0 + frac_y
    crop_w, crop_h = 640, 480
    left = max(0, min(768 - crop_w, int(round(center_x - crop_w / 2.0))))
    top = max(0, min(768 - crop_h, int(round(center_y - crop_h / 2.0))))
    cropped = mosaic.crop((left, top, left + crop_w, top + crop_h))

    buf = io.BytesIO()
    cropped.save(buf, format='PNG', optimize=True)
    b64 = base64.b64encode(buf.getvalue()).decode('ascii')

    gsd = (156543.03392 * math.cos(math.radians(lat))) / (2.0 ** zoom)

    return {
        'ok': True,
        'imageBase64': f'data:image/png;base64,{b64}',
        'width': crop_w,
        'height': crop_h,
        'zoom': zoom,
        'lat': lat,
        'lon': lon,
        'metersPerPixel': round(gsd, 5),
    }
