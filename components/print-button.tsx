'use client'
import { Printer } from 'lucide-react'
import { Button } from './ui/button'
export const PrintButton = () => <Button onClick={() => window.print()}><Printer /> Print or save as PDF</Button>
