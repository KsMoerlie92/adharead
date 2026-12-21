# Pakbon-API (productieroute)

De Itemlijst Validator leest pakbonnen uit met Azure OpenAI.

- **Prototype (nu, adharead):** endpoint, deployment en sleutel vul je per gebruiker in bij ⚙️ Instellingen in het pakbonvenster. De sleutel blijft alleen in die browser.
- **Productie (Upgrade 2.0 / Azure Static Web App):** deze Azure Function doet de aanroep met een **managed identity**. Er staat dan nergens een sleutel.

## In productie zetten

1. Kopieer deze map naar de productierepo als `api/` (dus `api/package.json`, `api/src/functions/pakbon.js`).
2. Zet in de workflow `api_location: "api"`.
3. Azure portal → Static Web App → **Identity**: zet een (user-assigned) managed identity aan.
4. Azure OpenAI-resource → **Access control (IAM)**: geef die identity de rol **Cognitive Services OpenAI User**.
5. Static Web App → **Configuration** → app settings:
   - `AZURE_OPENAI_ENDPOINT` = `https://<naam>.openai.azure.com`
   - `AZURE_OPENAI_DEPLOYMENT` = de naam van het vision-model (bijv. `gpt-4o`)
   - `AZURE_CLIENT_ID` = client-ID van de user-assigned identity (alleen bij user-assigned)
6. Zet in `Itemlijst-Validator/index.html`, vóór `val-pakbon.js`:
   ```html
   <script>window.PAKBON_API = '/api/pakbon';</script>
   ```
   De knop ⚙️ Instellingen verdwijnt dan. De validator stuurt de pakbon naar `/api/pakbon`.

**Let op:** zet de site achter Entra ID-login (alleen IHC-gebruikers), zodat alleen ingelogde collega's de API kunnen aanroepen.
