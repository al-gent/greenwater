'use client'

import { useId, useRef } from 'react'

export default function GfwAttribution({ view = 'ports' }: { view?: 'ports' | 'track' | 'replay' }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const heading = useId()
  return (
    <div className="flex flex-wrap items-center gap-x-3 text-[11px] text-gray-600 sm:text-xs">
      <a href="https://globalfishingwatch.org/" className="underline underline-offset-2 hover:text-teal">
        Powered by Global Fishing Watch.
      </a>
      <button type="button" aria-haspopup="dialog" onClick={() => dialog.current?.showModal()}
        className="min-h-7 font-medium text-teal hover:underline">
        About this data
      </button>
      <dialog ref={dialog} aria-labelledby={heading}
        className="m-auto w-[calc(100%-2rem)] max-w-md rounded-2xl bg-white p-6 text-left text-sm leading-relaxed text-gray-700 shadow-xl backdrop:bg-navy/50">
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 id={heading} className="text-lg font-bold text-navy">About this data</h2>
          <button type="button" className="min-h-9 px-2 font-semibold text-teal hover:underline"
            onClick={() => dialog.current?.close()}>Close</button>
        </div>
        <div className="space-y-3">
          <p>
            Global Fishing Watch uses vessel radio signals (AIS) to identify port visits{view !== 'ports' && ' and periods of slow movement at sea (loitering)'}.
            Coverage can be incomplete or delayed. A vessel may have moved since its last recorded visit.
          </p>
          {view !== 'ports' && (
            <p>
              VesselConnect draws lines between selected events. Actual routes may differ, and a vessel’s presence alone cannot establish whether researchers collected samples.
            </p>
          )}
          {view === 'replay' && (
            <p>
              The replay rounds times and coordinates. We estimate dashed routes to and from ports using{' '}
              <a className="underline" href="https://www.naturalearthdata.com/">Natural Earth</a> coastlines.
              Small islands and narrow channels may be missing. We leave gaps when we can’t find a plausible route or the gap between events exceeds 30 days.
            </p>
          )}
          <p className="text-xs text-gray-600">
            We filter and adapt{' '}
            <a className="underline" href="https://globalfishingwatch.org/our-apis/documentation/docs/v3/events/">Global Fishing Watch event data</a>
            {' '}provided under{' '}
            <a className="underline" href="https://creativecommons.org/licenses/by-nc/4.0/">CC BY-NC 4.0</a>.
          </p>
        </div>
      </dialog>
    </div>
  )
}
