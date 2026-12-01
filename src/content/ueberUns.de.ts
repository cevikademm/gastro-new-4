/**
 * "Über uns" metni (Almanca) — TEK kaynak.
 * Hem React sayfası (src/pages/info/InfoPage.tsx → about.de) hem sunucu tarafı
 * SEO HTML'i (src/seo/model/pages.ts → /ueber-uns) buradan okur.
 * Metin Adem'den geldi (2026-12-01); değiştirirken iki yer otomatik güncellenir.
 */
export interface UeberUnsSection {
  h?: string;
  p: string[];
  list?: string[];
  /** Kalın vurgulanan kapanış satırı (ör. slogan). */
  emphasis?: string;
}

export const UEBER_UNS_DE: { title: string; subtitle: string; sections: UeberUnsSection[] } = {
  title: 'Über uns',
  subtitle: 'Wir liefern nicht nur Küchentechnik. Wir realisieren Gastronomiekonzepte.',
  sections: [
    {
      p: [
        '2MC Gastro ist Ihr kompetenter Partner für professionelle Gastronomietechnik, individuelle Küchenplanung und schlüsselfertige Gastronomieprojekte mit Sitz in Köln.',
        'Wir begleiten Gastronomiebetriebe, Restaurants, Hotels, Franchiseunternehmen, Investoren und Einrichtungen der Gemeinschaftsverpflegung von der ersten Idee bis zur erfolgreichen Realisierung ihres Projekts.',
        'Unser Anspruch ist es, professionelle Küchen zu schaffen, die nicht nur technisch überzeugen, sondern auch wirtschaftlich, funktional und zukunftsorientiert sind.',
      ],
    },
    {
      h: 'Alles aus einer Hand. Für deine Küche.',
      p: [
        'Von der individuellen Beratung über die professionelle 2D- und 3D-Planung bis hin zur Lieferung und fachgerechten Montage bieten wir ganzheitliche Lösungen, die exakt auf die Anforderungen unserer Kunden abgestimmt sind.',
        'Durch die Zusammenarbeit mit international etablierten Herstellern wie Fagor Professional, Diamond, Combisteel und HENDI verbinden wir hochwertige Küchentechnik mit professioneller Projektkompetenz.',
      ],
    },
    {
      h: 'Unsere Leistungen',
      p: [],
      list: [
        'Individuelle Gastronomieberatung und Projektentwicklung',
        'Professionelle 2D- und 3D-Küchenplanung',
        'Schlüsselfertige Gastronomie- und Großküchenprojekte',
        'Professionelle Koch-, Kühl-, Spül- und Vorbereitungstechnik',
        'Individuelle Kühl- und Tiefkühlraumlösungen',
        'Gastronomieeinrichtung und Interior Design',
        'Planung und Ausstattung von Foodtrucks und Verkaufsfahrzeugen',
        'Lieferung, fachgerechte Montage und Inbetriebnahme',
        'Individuelle Leasing- und Finanzierungsmöglichkeiten',
        'Projektbetreuung in Deutschland und Europa',
      ],
    },
    {
      h: 'Unsere Philosophie',
      p: [
        'Jede erfolgreiche Gastronomie beginnt mit einem durchdachten Konzept. Deshalb betrachten wir nicht nur einzelne Geräte, sondern das gesamte Zusammenspiel aus Arbeitsabläufen, Raumgestaltung, Energieeffizienz und Wirtschaftlichkeit.',
        'Ob Neueröffnung, Modernisierung oder Expansion – wir entwickeln Lösungen, die mit Ihrem Unternehmen wachsen.',
        'Mit 2MC Gastro entscheiden Sie sich für einen Partner, der Ihre Vision versteht und gemeinsam mit Ihnen umsetzt.',
      ],
      emphasis: 'Ihre Vision. Unsere Kompetenz. Ihr Erfolg.',
    },
    { p: ['2MC Gastro – Alles aus einer Hand. Für deine Küche.'] },
  ],
};
