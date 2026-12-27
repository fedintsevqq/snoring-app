package com.plugin.night_recorder

import android.app.Activity
import android.os.Bundle
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Button

/** Public rationale entry point required by Health Connect. No health lookup or network access. */
class HealthConnectPrivacyActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val density = resources.displayMetrics.density
        val padding = (24 * density).toInt()
        val content = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(padding,padding,padding,padding)
            addView(TextView(this@HealthConnectPrivacyActivity).apply {
                textSize = 22f
                text = "ХрапаНет · Данные Health Connect"
            })
            addView(TextView(this@HealthConnectPrivacyActivity).apply {
                textSize = 16f
                text = "По вашему запросу приложение читает только данные выбранной ночи: пульс, насыщение кислородом, частоту дыхания, стадии сна и, только при отдельном выборе, артериальное давление. Данные не отправляются на сервер, не используются для обучения моделей и не изменяются в Health Connect. Перед сохранением в локальном дневнике вы увидите предварительный результат. Отказ от доступа не мешает записи звука. Разрешения можно отозвать в системных настройках Health Connect; импортированные сведения можно удалить из ночной сессии. Показатели предназначены для обсуждения со специалистом, а не для медицинской диагностики."
            })
            addView(Button(this@HealthConnectPrivacyActivity).apply {
                text = "Закрыть"
                setOnClickListener { finish() }
            })
        }
        setContentView(ScrollView(this).apply { addView(content) })
    }
}
