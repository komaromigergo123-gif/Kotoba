// Original drawings from the approved design study (issue #26). Decorative only.
export function Cat() {
  return (
    <svg className="design-cat" viewBox="0 0 202 108" aria-hidden="true">
      <ellipse cx="104" cy="96" rx="88" ry="6" fill="currentColor" opacity=".14" />
      <g fill="#191922" stroke="var(--text)" strokeOpacity=".43" strokeWidth="1.2">
        <path d="M56 77C63 33 94 18 123 26C151 33 169 62 163 82C155 100 113 97 82 96Z" />
        <path d="M140 72C165 78 184 63 181 45C180 33 171 36 173 25C177 13 193 28 195 44C200 73 176 98 136 96C113 95 117 70 140 72Z" />
        <path d="M31 49L28 18Q28 12 33 15L56 33Q66 31 74 34L92 13Q97 7 97 15L99 48Q118 77 91 89Q72 100 42 91Q12 82 31 49Z" />
        <path d="M97 81Q116 77 123 88Q126 98 113 98L92 98Q79 97 84 89Q87 83 97 81M38 85Q52 80 61 88Q68 98 55 98H29Q18 96 24 90Z" />
      </g>
      <g fill="#edb7a3">
        <path d="M34 25L47 36L36 42Z M91 22L81 35L92 40Z" />
        <path d="M57 71Q61 69 65 71L61 75Z" />
      </g>
      <g fill="#edda9f">
        <ellipse cx="44" cy="61" rx="8" ry="9" />
        <ellipse cx="78" cy="61" rx="8" ry="9" />
      </g>
      <g fill="#171720">
        <ellipse cx="42" cy="61" rx="4" ry="7" />
        <ellipse cx="76" cy="61" rx="4" ry="7" />
      </g>
      <g fill="none" stroke="#fff5dd" strokeLinecap="round" strokeWidth="1.4">
        <path d="M61 75q-2 4-6 2m6-2q2 4 6 2M29 70l12 2M29 79l12-3M83 72l13-3M84 76l12 3M41 57h1m33 0h1" />
        <path
          opacity=".5"
          d="M98 97q-2-3 1-5m6 5q-2-3 1-5M35 97q-2-3 1-5m6 5q-2-3 1-5M114 32q22-1 35 19"
        />
      </g>
      <path
        d="M31 70L9 67M32 78L8 83"
        stroke="currentColor"
        strokeLinecap="round"
        strokeWidth="1.5"
      />
    </svg>
  );
}
export function Train() {
  return (
    <svg
      className="design-train"
      viewBox="0 0 640 290"
      preserveAspectRatio="xMidYMid slice"
      aria-hidden="true"
    >
      <defs>
        <pattern id="office" width="32" height="22" patternUnits="userSpaceOnUse">
          <rect width="32" height="22" fill="#204853" />
          <path d="M4 5h10v10H4zm16 0h9v10h-9z" fill="#37636a" />
          <path d="M5 5h9v3H5z" fill="#89b0a9" />
        </pattern>
        <pattern id="rail" width="46" height="48" patternUnits="userSpaceOnUse">
          <rect width="3" height="48" fill="#102b37" />
        </pattern>
      </defs>
      <path fill="#50868c" d="M0 0h640v290H0z" />
      <path
        fill="#38636f"
        d="M0 135h26V94h35V75h10v19h39v42h25V69h23v10h28v40h27V94h43v23h24V51h20V31h4v20h26v76h36V85h36v10h58v22h100V72h80v142H0Z"
      />
      <path
        fill="#153946"
        d="M0 139h109V94h74v43h59v-21h56v35h22V88h86v55h18V98h85v-9h50v36h81v164H0z"
      />
      <path
        fill="url(#office)"
        d="M14 64h83v136H14zm168 58h64v78h-64zm230-53h80v139h-80zm122 26h88v144h-88z"
      />
      <g fill="#f3cc89">
        <path d="M52 93h10v9H52zm16 0h10v9H68zm112 44h30v7h-30zm48 44h10v8h-10zm192-88h25v10h-25zm32 45h10v10h-10zm16-23h10v9h-10zm100 23h21v8h-21zM338 103h12v8h-12zm17 0h12v8h-12z" />
      </g>
      <path
        stroke="#1b3641"
        strokeWidth="2"
        fill="none"
        d="M-20 54Q377 202 695 25M-20 84Q318 179 695 54M0 126L660 41M336 0v176m-21-146h46m-46 17h46"
      />
      <path fill="#112735" d="M0 191h640v99H0z" />
      <path fill="url(#rail)" d="M0 158h640v40H0z" />
      <path stroke="#0c2532" strokeWidth="5" d="M0 161h640m-640 21h640" />
      <path
        fill="none"
        stroke="#0d212b"
        strokeWidth="17"
        d="M27-15v208q0 26 26 26h515q27 0 27-26V-8M272 0v215M0 12h640"
      />
      <path stroke="#7ea7a4" strokeWidth="3" d="M266 0v208M585 0v202M0 23h640M40 217h510" />
      <path stroke="#102631" strokeWidth="9" d="M0 26h640" />
      {[117, 229, 455, 566].map((x) => (
        <g key={x} transform={'translate(' + x + ' 0)'}>
          <path stroke="#142c35" strokeWidth="9" d="M0 22v31" />
          <path
            stroke="#e1dec2"
            strokeWidth="5"
            strokeLinejoin="round"
            d="M0 52l-14 24h28Z"
            fill="none"
          />
        </g>
      ))}
      <path fill="#0d202b" d="M0 229h640v61H0z" />
      <path fill="#31616a" d="M0 235h640v5H0Z" />
    </svg>
  );
}
