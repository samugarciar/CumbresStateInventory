# Alertas de portales → agente de captaciones (sin n8n)

Los portales (Mercado Libre, FincaRaíz…) mandan por correo los anuncios nuevos de
una búsqueda guardada. Este guion revisa ese buzón cada 5 minutos y le reenvía cada
correo a la plataforma (`POST /api/agentes/captaciones/intake-email`), que extrae
los anuncios, los califica y los deja en `/captaciones`.

Hace lo mismo que el flujo de n8n `n8n/captaciones-alertas-portales.json`, pero
corre en Google Apps Script, dentro de la misma cuenta de Gmail que recibe las
alertas: no necesita servidor ni contraseñas.

## Instalarlo (una sola vez, unos 5 minutos)

Con la sesión iniciada en **la cuenta de Gmail que recibe las alertas**:

1. Abre <https://script.google.com> → **Nuevo proyecto**. Ponle de nombre
   «Alertas de portales».
2. Borra lo que trae `Código.gs` y pega el contenido de [`Codigo.gs`](Codigo.gs).
   Guarda.
3. **Configuración del proyecto** (el engranaje) → **Propiedades del script** →
   agrega:
   - `CAPTACIONES_WEBHOOK_TOKEN`: el mismo valor que tiene esa variable en Vercel
     (es el que usaba la credencial «Header Auth» de n8n).
   - `AVISAR_A` (opcional): el correo que debe recibir «N prospecto(s) nuevo(s)».
   - `BUSQUEDA` (opcional): solo si el flujo de n8n usaba otro filtro o una
     etiqueta, p. ej. `label:captaciones newer_than:2d`.
4. En el editor, elige la función **`marcarLoQueYaEsta`** y pulsa **Ejecutar**.
   Google pide autorizar el guion (leer Gmail, enviar correo y conectarse a la
   plataforma): acepta. Esto marca como atendidos los correos que n8n ya procesó.
5. Elige **`instalarActivador`** y pulsa **Ejecutar**. Queda corriendo cada 5 minutos.
6. **Desactiva el flujo en n8n** («Alertas de portales»). Mientras los dos estén
   encendidos cada correo se procesa dos veces; no se duplican prospectos (la
   plataforma los reconoce), pero sí se paga dos veces la lectura.

## Comprobar que funciona

- En script.google.com → **Ejecuciones**: debe verse `revisarAlertas` cada 5
  minutos, en verde.
- Al día siguiente, hacia las 7:30 a. m., deben entrar prospectos nuevos en
  `/captaciones` como siempre.

## Qué hace cuando algo falla

- Un correo que la plataforma no pudo procesar se reintenta una vez más; si
  vuelve a fallar se deja quieto y se avisa a `AVISAR_A`.
- Si el agente está **pausado** en `/agentes`, no se cuenta como fallo: se
  vuelve a intentar en la siguiente ejecución, mientras el correo tenga menos de 2 días.
- Si una ejecución falla por completo, Google le manda un resumen al dueño del guion.
