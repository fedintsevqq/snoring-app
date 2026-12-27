package com.plugin.night_recorder

import java.time.DayOfWeek
import java.time.LocalTime
import java.util.UUID

/** Matches shared iOS/TS contract: JS weekday numbering Sunday=0 (not ISO 7). */
internal object WakeAlarmBridgePolicy {
    fun canonicalId(id:String?):String {
        require(id!=null && runCatching { UUID.fromString(id).toString()==id }.getOrDefault(false)) { "invalidConfiguration" }
        return id
    }
    fun rule(id:String?,time:String?,repeatDays:List<Int>?):WakeAlarmPolicy.Rule {
        val validId=canonicalId(id)
        require(time!=null && Regex("^(?:[01][0-9]|2[0-3]):[0-5][0-9]$").matches(time)) { "invalidConfiguration" }
        require(repeatDays!=null && repeatDays.size in 1..7 && repeatDays.all{it in 0..6} && repeatDays.distinct().size==repeatDays.size) { "invalidConfiguration" }
        return WakeAlarmPolicy.Rule(validId,LocalTime.parse(time),repeatDays.map{DayOfWeek.of(if(it==0)7 else it)}.toSet())
    }
    fun optionalRule(id:String?,time:String?,repeatDays:List<Int>?):WakeAlarmPolicy.Rule? =
        if(id==null && time==null && repeatDays==null)null else rule(id,time,repeatDays)
    fun confirm(confirmed:Boolean?) { require(confirmed==true){ "confirmationRequired" } }
}
