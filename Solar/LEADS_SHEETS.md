# Gestão de Leads — AgroSol Engenharia Solar

- **Planilha Google Sheets:** [Abrir Planilha de Leads (AgroSol)](https://docs.google.com/spreadsheets/d/19ljE4v2rGePRsWkntGhiX7mb2zSchDdcFRlkyYv_-fI/edit)
- **Atalho direto no Windows:** [Planilha_Leads_AgroSol.url](./Planilha_Leads_AgroSol.url)
- **ID da Planilha:** `19ljE4v2rGePRsWkntGhiX7mb2zSchDdcFRlkyYv_-fI`
- **Webhook Apps Script (Ativo em `src/app.js`):** `https://script.google.com/macros/s/AKfycbzAIQPw5vXTKhjB0omJ23hmI_7bTusVtARBbtCcBzkLKmbcZCr6d2ToR18S1WCz9KmEqA/exec`

## Colunas configuradas (`Leads`)

`Data/Hora` | `Nome / Propriedade` | `WhatsApp` | `E-mail` | `Localidade` | `UF` | `Coordenadas` | `Fatura Atual (R$)` | `Consumo (kWh/mês)` | `Potência (kWp)` | `Qtd. Módulos` | `Módulo (Wp)` | `Área Telhado (m²)` | `Investimento (R$)` | `Economia Mensal (R$)` | `Payback` | `Status` | `Observações`

## Como conectar o botão "Gerar e Baixar PDF" do site a esta planilha (opcional)

Como o site roda de forma estática no GitHub Pages, você pode receber os leads automaticamente nesta planilha usando um **Google Apps Script** gratuito:

1. Abra a planilha no link acima e vá em **Extensões → Apps Script**.
2. Cole o código abaixo e salve:

```javascript
function doPost(e) {
  var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Leads');
  var data = JSON.parse(e.postData.contents);
  sheet.appendRow([
    new Date().toLocaleString('pt-BR'),
    data.name || '',
    data.whatsapp || '',
    data.email || '',
    data.locationLabel || '',
    data.uf || '',
    data.coords || '',
    data.monthlyBill || '',
    data.monthlyKwh || '',
    data.installedKwp || '',
    data.moduleCount || '',
    data.modulePowerW || '',
    data.roofAreaM2 || '',
    data.investmentMid || '',
    data.monthlySavings || '',
    data.payback || '',
    'Novo Lead',
    ''
  ]);
  return ContentService
    .createTextOutput(JSON.stringify({ ok: true }))
    .setMimeType(ContentService.MimeType.JSON);
}
```

3. Clique em **Implantar → Nova implantação → App da Web** (*Executar como: Você* / *Quem pode acessar: Qualquer pessoa*).
4. Copie a URL gerada (`/exec`) e me envie aqui para eu conectar direto no envio do formulário de PDF em `src/app.js`.
