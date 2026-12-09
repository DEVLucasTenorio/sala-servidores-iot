# Arquitetura e Contrato de Dados

## Fluxo Ponta a Ponta

~~~mermaid
flowchart LR
    subgraph Hardware["Sala de Servidores (ESP32)"]
        DHT["DHT22 (GPIO 7)"] --> ESP["ESP32"]
        MQ2["MQ-2 Gas (GPIO 4/5)"] --> ESP
        BTN["Botao (GPIO 17)"] --> ESP
        ESP --> LCD["LCD 16x2 I2C"]
        ESP --> LEDS["3 LEDs (GPIO 12/13/14)"]
        ESP --> BUZ["Buzzer (GPIO 6)"]
    end

    API["API Open-Meteo\n(Temp. Externa)"] -->|HTTPS GET| ESP

    subgraph AWS["AWS Cloud (Learner Lab)"]
        IOT["AWS IoT Core\nMQTT TLS"]
        RULE["IoT Rule\nSQL Routing"]
        DDB[("AWS DynamoDB\nPK: dispositivo\nSK: timestamp")]
    end

    ESP -->|Publish JSON\nsenai134/dispositivo/telemetria| IOT
    IOT --> RULE --> DDB
~~~

## Contrato MQTT e DynamoDB

* **Tópico de publicação:** `senai134/sala-servidores-01/telemetria`
* **Regra SQL (AWS IoT Core):**
  `SELECT * FROM 'senai134/+/telemetria'`
* **Chaves do DynamoDB:**
  * Partition Key (String): `dispositivo`
  * Sort Key (Number): `timestamp`

### Exemplo de Payload JSON

~~~json
{
  "dispositivo": "sala-servidores-01",
  "temperatura_interna": 24.5,
  "gas_pct": 12,
  "gas_raw": 490,
  "gas_digital": false,
  "temperatura_externa": 22.1,
  "nivel_alerta": 0,
  "status": "OPERACAO NORMAL",
  "silenciado": false,
  "timestamp": 1733768400
}
~~~
