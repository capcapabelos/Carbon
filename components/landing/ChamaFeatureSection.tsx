'use client'

export default function ChamaFeatureSection() {
  return (
    <section
      style={{
        backgroundColor: '#000', // Negro absoluto
        padding: '6rem 2rem',
        position: 'relative',
        overflow: 'hidden',
      }}
    >
      {/* 🌫️ Gradiente superior para suavizar la transición */}
      <div
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          height: '20%',
          background: 'linear-gradient(to bottom, rgba(0,0,0,1) 0%, rgba(0,0,0,0) 100%)',
          pointerEvents: 'none',
          zIndex: 1,
        }}
      />

      {/* 🧠 Título principal con degradado Apple-style */}
      <h2
        style={{
          textAlign: 'center',
          fontSize: '3.2rem',
          fontWeight: 800,
          letterSpacing: '-1.5px',
          lineHeight: 1.1,
          marginBottom: '4rem',
          background: 'linear-gradient(to bottom, #ffffff 40%, #777777 100%)',
          WebkitBackgroundClip: 'text',
          WebkitTextFillColor: 'transparent',
          zIndex: 2,
          position: 'relative',
        }}
      >
        Built for the present.
      </h2>

      {/* 🔝 CARD PRINCIPAL - Presentando a Thalia */}
      <div
        style={{
          maxWidth: '1200px',
          margin: '0 auto',
          backgroundColor: '#0a0a0a', // Gris casi negro
          borderRadius: '2.5rem',
          padding: '4rem 3rem',
          display: 'flex',
          flexWrap: 'wrap',
          gap: '3rem',
          alignItems: 'center',
          justifyContent: 'center',
          position: 'relative',
          zIndex: 2,
          border: '1px solid rgba(255, 255, 255, 0.08)', // Borde sutil
          boxShadow: '0 40px 100px -20px rgba(0,0,0,0.5)',
        }}
      >
        {/* Lado izquierdo: Imagen de Thalia Surf */}
        <div style={{ flex: '1 1 400px', textAlign: 'center' }}>
          <div
            style={{
              width: '100%',
              height: '350px',
              backgroundColor: '#000',
              borderRadius: '1.5rem',
              border: '1px solid rgba(255, 255, 255, 0.05)',
              // APLICACIÓN DE LA IMAGEN
              backgroundImage: 'url(/avatars/thaliasurf.png)',
              backgroundSize: 'cover',
              backgroundPosition: 'center',
              overflow: 'hidden', // Asegura que la imagen respete el border-radius
            }}
          >
            {/* El contenido anterior (la esfera) se ha eliminado para mostrar la imagen de fondo */}
          </div>
        </div>

        {/* Texto lado derecho: Presentación de Thalia */}
        <div style={{ flex: '1 1 500px' }}>
          <h3 style={{ fontSize: '2.2rem', fontWeight: 700, marginBottom: '1.2rem', color: '#fff', letterSpacing: '-0.5px' }}>
            Meet Thalia.
          </h3>
          <p style={{ fontSize: '1.15rem', lineHeight: 1.6, color: '#888', maxWidth: '450px' }}>
            Driving creativity with the unstoppable force of a tidal wave. She embodies flow, power, and precision in every challenge.
          </p>
        </div>
      </div>

      {/* 🔻 GRID DE 6 CARDS - Refactorizadas */}
      <div
        style={{
          maxWidth: '1200px',
          margin: '3rem auto 0',
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))',
          gap: '2rem',
          position: 'relative',
          zIndex: 2,
        }}
      >
        {[1, 2, 3, 4, 5, 6].map((i) => (
          <div
            key={i}
            style={{
              backgroundColor: '#080808',
              borderRadius: '2rem',
              height: '520px',
              display: 'flex',
              flexDirection: 'column',
              overflow: 'hidden',
              border: '1px solid rgba(255, 255, 255, 0.05)',
              transition: 'all 0.4s cubic-bezier(0.16, 1, 0.3, 1)',
            }}
          >
            <div style={{ padding: '2rem' }}>
              <div style={{ 
                width: '32px', 
                height: '32px', 
                borderRadius: '8px', 
                background: 'rgba(255,255,255,0.05)', 
                marginBottom: '1.5rem',
                border: '1px solid rgba(255,255,255,0.1)'
              }} />
              <h4 style={{ margin: 0, fontSize: '1.4rem', fontWeight: 600, color: 'white' }}>Feature {i}</h4>
              <p style={{ fontSize: '1rem', marginTop: '0.7rem', color: '#666', lineHeight: 1.5 }}>
                Streamline your productivity with advanced data processing.
              </p>
            </div>
            
            {/* Espacio para imagen/video */}
            <div
              style={{
                flex: 1,
                margin: '0 1.5rem 1.5rem',
                backgroundColor: '#000',
                borderRadius: '1.2rem',
                border: '1px solid rgba(255, 255, 255, 0.03)',
                backgroundImage: `radial-gradient(circle at center, rgba(255,255,255,0.02) 0%, transparent 100%)`,
              }}
            />
          </div>
        ))}
      </div>

      {/* Gradiente inferior para cerrar la sección */}
      <div
        style={{
          position: 'absolute',
          bottom: 0,
          left: 0,
          right: 0,
          height: '10%',
          background: 'linear-gradient(to top, rgba(0,0,0,1) 0%, rgba(0,0,0,0) 100%)',
          pointerEvents: 'none',
          zIndex: 3,
        }}
      />
    </section>
  )
}