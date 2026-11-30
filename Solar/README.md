# AgroSol Engenharia — Simulador Fotovoltaico & Análise de Telhado

Aplicação web completa para dimensionamento fotovoltaico On-Grid voltada ao Agronegócio (SP e Sul de Minas), com:
- **4 Abas:** Início (Landing Page comercial), Localização & Telhado, Simulador & Casinha Interativa e Gráficos & PDF.
- **Google Maps Satélite + NASA POWER:** Climatologia real de 20 anos (GHI + temperatura T2M) e transposição solar POA automática.
- **Calculador de Área de Telhado em Python:** Upload de imagem (Google Maps, Earth ou Drone) ou captura direta do satélite selecionado.
- **Casinha Interativa SVG + Exportação em PDF.**

## Rodar localmente
```bash
pip install -r requirements.txt
python server.py 8080
```
Acesse: `http://localhost:8080`

## Hospedar de graça (GitHub + Render — com Python ativo)
1. Suba este repositório para o **GitHub**.
2. Acesse [render.com](https://render.com) → **New → Web Service** (ou **Blueprint** usando o `render.yaml` incluído).
3. Conecte o repositório e clique em **Deploy** (`Build: pip install -r requirements.txt` | `Start: python server.py`).

## Hospedar direto no GitHub Pages (100% estático)
1. No repositório do GitHub, vá em **Settings → Pages**.
2. Em **Build and deployment**, selecione **Deploy from a branch** → branch `main` → pasta `/ (root)` e clique em **Save**.
3. O site funcionará com fallback automático em JavaScript para o cálculo de área de telhado por imagem.
