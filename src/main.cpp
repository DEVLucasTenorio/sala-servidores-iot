#include <Arduino.h>
#include <WiFi.h>
#include <LiquidCrystal_I2C.h>


LiquidCrystal_I2C lcd(0x27, 20, 4);
//*====================FUNÇÕES================================================================================================================================================
void atualizarLCD();

//*==================VARIAVEIS GLOBAIS=========================================================================================================================================
float tempIn = 24.5;
float umidadeIn = 52.0;
float tempExtApi = 22.0;
bool alertaGas = false;
bool wifiOk = false;
bool awsOk = false;

unsigned long ultimaTroca = 0;
bool statusDaTela = false;

void setup()
{
    Serial.begin(115200);
    lcd.init();
    lcd.backlight();
    lcd.setCursor(0, 0);
    lcd.print("Sala Servidores");

    lcd.setCursor(0, 1);
    lcd.print("Iniciando...");
}

void loop()
{
    atualizarLCD();
}

void atualizarLCD()
{
    unsigned long agora = millis();
    if (millis() - ultimaTroca >= 3000)
    {
        ultimaTroca = agora;
        statusDaTela = !statusDaTela;
        lcd.clear();
    }

    if (!statusDaTela)
    {
        lcd.setCursor(0, 0);
        lcd.print("In: ");
        lcd.print(tempIn, 1);
        lcd.print("C U: ");
        lcd.print((int)umidadeIn);
        lcd.print("%");

        lcd.setCursor(0, 1);
        lcd.print("Ext: ");
        lcd.print(tempExtApi, 1);
        lcd.print(alertaGas ? "C GAS!" : "C OK");
    }
    else
    {
        lcd.setCursor(0, 0);
        lcd.print(wifiOk ? "WiFi:ON " : "WiFi:OFF ");
        lcd.print(awsOk ? "AWS:ON " : "AWS:OFF ");

        lcd.setCursor(0, 1);
        bool alerta = alertaGas || tempIn >= 27.0 || umidadeIn < 30.0 || umidadeIn > 60.0;
        lcd.print(alerta ? "STATUS:ALERTA! " : "STATUS:NORMAL! ");
    }
}