import type { TemplatePayload } from '@/lib/whatsapp/template-validators'

/** The name the one-tap button submits; the reminder cron sends it by this name. */
export const REMINDER_TEMPLATE_NAME = 'appointment_reminder'

/**
 * Body per UI language. The cron fills {{1}} name, {{2}} service and
 * {{3}} day and time (see sendBookingReminders). Meta refuses a body
 * that starts or ends with a variable, so each one ends in a sentence.
 */
const BODIES: Record<string, { language: string; body: string; sample: string[] }> = {
  en: {
    language: 'en',
    body: 'Hi {{1}}, this is a reminder of your {{2}} booking on {{3}}. Reply to this message if you need to change it.',
    sample: ['Ama', 'Haircut', 'Mon 15 Dec, 10:00'],
  },
  es: {
    language: 'es',
    body: 'Hola {{1}}, te recordamos tu reserva de {{2}} el {{3}}. Responde a este mensaje si necesitas cambiarla.',
    sample: ['Ana', 'Corte de pelo', 'lun 15 dic, 10:00'],
  },
  pt: {
    language: 'pt_BR',
    body: 'Olá {{1}}, lembramos a sua reserva de {{2}} em {{3}}. Responda a esta mensagem se precisar de mudar.',
    sample: ['Ana', 'Corte de cabelo', 'seg 15 dez, 10:00'],
  },
  ko: {
    language: 'ko',
    body: '안녕하세요 {{1}}님, {{2}} 예약 일정({{3}})을 알려드립니다. 변경이 필요하면 이 메시지에 답장해 주세요.',
    sample: ['지민', '헤어컷', '12월 15일 (월) 10:00'],
  },
}

export function reminderTemplate(locale: string): TemplatePayload {
  const pick = BODIES[locale.slice(0, 2).toLowerCase()] ?? BODIES.en
  return {
    name: REMINDER_TEMPLATE_NAME,
    category: 'Utility',
    language: pick.language,
    body_text: pick.body,
    sample_values: { body: pick.sample },
  }
}
