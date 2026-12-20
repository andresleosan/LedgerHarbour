# Lector local de LedgerHarbour

Desde esta carpeta, con Node 24, ejecuta `npm ci` y `npm run check`. El segundo comando comprueba el código, corre las pruebas con datos sintéticos y genera el ejecutable.

- `node dist/lh-reader.mjs inspect archivo.pdf` cuenta las páginas y las que tienen texto utilizable. Trabaja en memoria, con un máximo de 10 MiB y 20 páginas. Las páginas giradas se reservan para lectura por imagen.
- `node dist/lh-reader.mjs check-config config.example.json` valida el formato de la configuración sin abrir conexiones ni leer el token. Las rutas relativas parten de la carpeta del JSON.

El ejemplo presupone un servidor de inferencia local gestionado por separado. Los umbrales de rendimiento quedan pendientes de medición. La integración con la cola y el arranque automático siguen pendientes.

El contrato procede de `../src/modules/worker/contract.ts`. Tras editarlo, ejecuta `node scripts/sync-contract.mjs` desde esta carpeta.
