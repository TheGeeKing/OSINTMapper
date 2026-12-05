// @vitest-environment jsdom
import React, { act, type ComponentType, type ReactNode } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { I18nProvider } from '../i18n/index.tsx';
import EntityPanel from './EntityPanel.tsx';
import type { Entity } from '../lib/graphTypes.ts';
import { useConstantes } from '../lib/constantesTraduites.ts';
import fr from '../i18n/fr.ts';

const theme = {
  bg: '#0d1117', surface: '#161b22', surfaceAlt: '#1c2333', border: '#2a3140', borderHi: '#3d4868',
  text: '#e2e4ed', textSecondary: '#8b8fa8', textMuted: '#626a80', accent: '#58a6ff',
  success: '#10b981', warning: '#f59e0b', danger: '#ef4444', shadow: '#0008', itemHover: '#222',
};

const lieu = (metadata = {}) => ({
  id: 'e1', type: 'location', subtype: 'loc_address', label: 'Gare', description: '', notes: '', x: 0, y: 0,
  color: '#10b981', metadata: { status: 'unverified', ...metadata }, comments: [], author: 'moi', createdAt: new Date().toISOString(),
});
const personne = { ...lieu(), id: 'e2', type: 'person', subtype: 'person_male', label: 'Thomas L.' };

let conteneur: HTMLElement, racine: Root;
beforeEach(() => {
  conteneur = document.createElement('div'); document.body.appendChild(conteneur);
  racine = createRoot(conteneur);
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.fetch = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({}) })) as unknown as typeof fetch;
});
afterEach(() => { act(() => racine.unmount()); conteneur.remove(); localStorage.clear(); });

/** Ces tests ne fournissent que les props que l'écran lit : le composant est vu sans contrat strict. */
const PanneauBrut = EntityPanel as unknown as ComponentType<Record<string, unknown>>;
function Panneau({ entity, ...props }: { entity: Entity } & Record<string, unknown>) {
  const cst = useConstantes();
  return (
    <PanneauBrut
      open entity={entity} link={null} t={theme} caseId="c1" userName="moi" collab={{ connected: false, send: () => {} }}
      stickers={[]} postits={[]} setSelectedId={() => {}} selectedId={entity.id} selectedLinkId={null}
      onClose={() => {}} onCloseLink={() => {}}
      updateEntity={() => {}} deleteEntity={() => {}} duplicateEntity={() => {}}
      updateLink={() => {}} deleteLink={() => {}} addEntity={() => {}} addLink={() => {}}
      links={[]} entities={[entity]} linkCount={() => 0}
      setLinkingFrom={() => {}} setHoldActive={() => {}} logAction={() => {}} genId={() => 'x'}
      CATEGORIES={cst.CATEGORIES} ALL_ITEMS={cst.ALL_ITEMS} LINK_TYPES={cst.LINK_TYPES}
      Icons={{}} isViewer={false} normalizeAddress={(a: string) => a} getStrengthFromConfidence={() => 'confirmed'}
      pluginEngine={null} {...props}
    />
  );
}

async function monter(element: ReactNode) {
  localStorage.setItem('om_lang', 'fr');
  await act(async () => racine.render(<I18nProvider><MemoryRouter>{element}</MemoryRouter></I18nProvider>));
  await act(async () => { await Promise.resolve(); });
}

const champ = (placeholder: string) => [...conteneur.querySelectorAll('input')].find(i => i.placeholder === placeholder);
async function saisir(input: HTMLInputElement | null | undefined, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set;
  await act(async () => { setter!.call(input, value); input!.dispatchEvent(new Event('input', { bubbles: true })); });
}

describe('champs propres au type', () => {
  it('un lieu affiche GPS, latitude, longitude et adresse sous le titre Localisation', async () => {
    await monter(<Panneau entity={lieu({ lat: '48.85', lng: '2.35', address: '1 rue X' })} />);
    expect(conteneur.textContent).toContain(fr['panneau.section.localisation']);
    expect(champ('43.1833, 5.7166')!.value).toBe('48.85, 2.35');
    expect(champ('48.8566')!.value).toBe('48.85');
    expect(champ('2.3522')!.value).toBe('2.35');
    expect(conteneur.querySelector(`input[value="1 rue X"]`)).not.toBeNull();
  });

  it('une personne a la section Spécificités, sans les champs de lieu', async () => {
    await monter(<Panneau entity={personne} />);
    expect(conteneur.textContent).toContain(fr['panneau.section.specifiques']);
    expect(conteneur.textContent).toContain(fr['champ.first_name']);
    expect(conteneur.textContent).toContain(fr['champ.birth_date']);
    expect(conteneur.textContent).not.toContain(fr['panneau.section.localisation']);
    expect(champ('48.8566')).toBeUndefined();
  });

  it("un type sans champ défini n'affiche aucune section de champs", async () => {
    const note = { ...personne, id: 'e3', type: 'custom', subtype: 'custom_note', label: 'Une note' };
    await monter(<Panneau entity={note} />);
    expect(conteneur.textContent).not.toContain(fr['panneau.section.specifiques']);
    expect(conteneur.textContent).not.toContain(fr['champ.first_name']);
  });

  it('un champ de personne est rangé dans metadata.props, pas à la racine', async () => {
    const updateEntity = vi.fn();
    await monter(<Panneau entity={personne} updateEntity={updateEntity} />);
    const prenom = [...conteneur.querySelectorAll('input')].find(i => i.closest('div')?.parentElement?.textContent.startsWith(fr['champ.first_name']));
    await saisir(prenom, 'Thomas');
    const patch = updateEntity.mock.calls.at(-1)![1](personne);
    expect(patch.metadata.props).toEqual({ first_name: 'Thomas' });
    expect(patch.metadata.first_name).toBeUndefined();
  });

  it("le nom suit l'identifiant tant qu'il n'a pas été renommé à la main", async () => {
    const compte = { ...personne, type: 'email', subtype: 'email_gmail', label: 'Gmail' };
    const updateEntity = vi.fn();
    await monter(<Panneau entity={compte} updateEntity={updateEntity} />);
    const mail = [...conteneur.querySelectorAll('input')].find(i => i.closest('div')?.parentElement?.textContent.startsWith(fr['champ.email']));
    await saisir(mail, 'bob@gmail.com');
    expect(updateEntity.mock.calls.at(-1)![1](compte).label).toBe('bob@gmail.com');
    const renomme = { ...compte, label: 'Compte de Bob' };
    expect(updateEntity.mock.calls.at(-1)![1](renomme).label).toBeUndefined();
  });

  it('champs libres : ajouter, saisir, marquer sensible, retirer', async () => {
    const updateEntity = vi.fn();
    const avec = { ...personne, metadata: { custom_rows: [{ id: 'a', key: 'Pointure', value: '43', sensitive: false }] } };
    await monter(<Panneau entity={avec} updateEntity={updateEntity} />);
    expect(conteneur.querySelectorAll('[data-custom-row]')).toHaveLength(1);
    const clic = async (el: Element | null) => act(async () => { el!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await clic(conteneur.querySelector('[data-custom-add]'));
    expect(updateEntity.mock.calls.at(-1)![1](avec).metadata.custom_rows).toHaveLength(2);
    await clic(conteneur.querySelector('[data-custom-sensitive]'));
    expect(updateEntity.mock.calls.at(-1)![1](avec).metadata.custom_rows[0].sensitive).toBe(true);
    await saisir(champ(fr['panneau.libre.valeur']), '44');
    expect(updateEntity.mock.calls.at(-1)![1](avec).metadata.custom_rows[0].value).toBe('44');
    await clic(conteneur.querySelector('[data-custom-remove]'));
    expect(updateEntity.mock.calls.at(-1)![1](avec).metadata.custom_rows).toBeUndefined();
  });

  it('champs libres : en lecture seule, pas de bouton ni de section vide', async () => {
    await monter(<Panneau entity={personne} isViewer />);
    expect(conteneur.querySelector('[data-custom-add]')).toBeNull();
    expect(conteneur.querySelector('[data-custom-row]')).toBeNull();
  });

  it("une nationalité invalide est signalée dans la fiche", async () => {
    await monter(<Panneau entity={{ ...personne, metadata: { props: { nationality: 'ZZ' } } }} />);
    expect(conteneur.querySelector('[data-field-state="invalid"]')!.textContent).toContain(fr['val.country.unknown']);
    expect(conteneur.textContent).toContain(fr['panneau.aVerifier']);
  });

  it('la saisie écrit lat/lng dans metadata, là où la carte les lit', async () => {
    const updateEntity = vi.fn();
    const entity = lieu();
    await monter(<Panneau entity={entity} updateEntity={updateEntity} />);
    await saisir(champ('43.1833, 5.7166'), '43.1833, 5.7166');
    const patch = updateEntity.mock.calls.at(-1)![1](entity);
    expect(patch.metadata).toMatchObject({ lat: '43.1833', lng: '5.7166', status: 'unverified' });
    expect(patch.metadata.props).toBeUndefined();
  });

  it('une latitude hors limites est signalée, sans être refusée', async () => {
    const updateEntity = vi.fn();
    await monter(<Panneau entity={lieu({ lat: '95', lng: '2' })} updateEntity={updateEntity} />);
    const badge = conteneur.querySelector('[data-field-state="invalid"]');
    expect(badge!.textContent).toContain(fr['val.coords.format']);
    expect(conteneur.textContent).toContain(fr['panneau.aVerifier']);
    await saisir(champ('48.8566'), '96');
    expect(updateEntity).toHaveBeenCalled();
  });

  it('une valeur correcte ne déclenche ni « à vérifier » ni message', async () => {
    await monter(<Panneau entity={lieu({ lat: '48.85', lng: '2.35' })} />);
    expect(conteneur.querySelector('[data-field-state="invalid"]')).toBeNull();
    expect(conteneur.textContent).not.toContain(fr['panneau.aVerifier']);
  });

  it('en lecture seule : champs verrouillés et pas de bouton de géolocalisation', async () => {
    await monter(<Panneau entity={lieu({ lat: '48.85', lng: '2.35' })} isViewer />);
    expect(champ('48.8566')!.readOnly).toBe(true);
    expect(conteneur.textContent).not.toContain(fr['panneau.geolocaliser']);
  });

  it('hors lecture seule, le bouton de géolocalisation est là', async () => {
    await monter(<Panneau entity={lieu()} />);
    expect(conteneur.textContent).toContain(fr['panneau.geolocaliser']);
  });
});

describe('valeurs retrouvées ailleurs dans le dossier', () => {
  const IMEI = '490154203237518';
  const base = { x: 0, y: 0, color: '#06b6d4', description: '', notes: '', comments: [], author: 'moi', createdAt: new Date().toISOString() };
  const technique = { ...base, id: 't1', type: 'techid', subtype: 'tech_imei', label: 'IMEI du suspect', metadata: { props: { value: IMEI } } };
  const telephone = { ...base, id: 't2', type: 'phone', subtype: 'phone_iphone', label: 'iPhone de Bob', metadata: { props: { imei: IMEI } } };
  const jumeau = { ...base, id: 't3', type: 'techid', subtype: 'tech_imei', label: 'Même IMEI saisi deux fois', metadata: { props: { value: IMEI } } };
  const autre = { ...base, id: 't4', type: 'techid', subtype: 'tech_imei', label: 'Autre IMEI', metadata: { props: { value: '356938035643809' } } };

  const monterTechnique = (props = {}) => monter(<Panneau entity={technique} entities={[technique, telephone, autre]} {...props} />);
  const bouton = (texte: string) => [...conteneur.querySelectorAll<HTMLElement>('[data-related] button')].find(b => b.textContent === texte);

  it('signale la même valeur dans un autre type, avec Voir et Lier', async () => {
    await monterTechnique();
    const bloc = conteneur.querySelector('[data-related]');
    expect(bloc!.textContent).toContain(fr['panneau.valeursPartagees']);
    expect(bloc!.textContent).toContain('iPhone de Bob');
    expect(bloc!.textContent).toContain(fr['panneau.memeValeur']);
    expect(bloc!.textContent).not.toContain(fr['panneau.doublon']);
    expect(bloc!.textContent).not.toContain('Autre IMEI');
  });

  it('un même type et la même valeur est un doublon possible', async () => {
    await monterTechnique({ entities: [technique, jumeau] });
    expect(conteneur.querySelector('[data-related]')!.textContent).toContain(fr['panneau.doublon']);
  });

  it("Lier crée le lien, Voir sélectionne l'autre entité", async () => {
    const addLink = vi.fn();
    const setSelectedId = vi.fn();
    await monterTechnique({ addLink, setSelectedId });
    await act(async () => { bouton(fr['panneau.lierEntite'])!.click(); });
    expect(addLink).toHaveBeenCalledWith('t1', 't2');
    await act(async () => { bouton(fr['panneau.voirEntite'])!.click(); });
    expect(setSelectedId).toHaveBeenCalledWith('t2');
  });

  it('un lien déjà posé remplace le bouton Lier', async () => {
    await monterTechnique({ links: [{ id: 'l1', from: 't2', to: 't1', type: 'related' }] });
    expect(conteneur.querySelector('[data-related]')!.textContent).toContain(fr['panneau.dejaLie']);
    expect(bouton(fr['panneau.lierEntite'])).toBeUndefined();
    expect(bouton(fr['panneau.voirEntite'])).toBeDefined();
  });

  it('en lecture seule : on peut voir, pas lier', async () => {
    await monterTechnique({ isViewer: true });
    expect(bouton(fr['panneau.voirEntite'])).toBeDefined();
    expect(bouton(fr['panneau.lierEntite'])).toBeUndefined();
  });

  it("rien à signaler quand la valeur est unique", async () => {
    await monter(<Panneau entity={autre} entities={[technique, telephone, autre]} />);
    expect(conteneur.querySelector('[data-related]')).toBeNull();
  });
});
