export const STORE_COMMUNICATION_VERSION=1;
export const COMMUNICATION_WORDING={
 appOrder:'I agree to receive WELLWITH order, payment, delivery and support notifications on app devices I enable.',
 appOffers:'I agree to receive WELLWITH offers and reorder reminders on app devices I enable.',
 whatsappService:'I agree to receive future WELLWITH invoice, order, delivery and support messages on my registered WhatsApp number, subject to number verification and valid sending permission.',
 whatsappOffers:'I agree to receive WELLWITH offers and reorder reminders on my registered WhatsApp number, subject to number verification and valid sending permission.',
 duration:'My choices remain in effect until I change or withdraw them. I can decline any choice and still shop.'
} as const;
export type StoreCommunicationChoices={appOrder:boolean;appOffers:boolean;whatsappService:boolean;whatsappOffers:boolean};
